/**
 * thinking — routes the model's reasoning into a right-hand overlay panel.
 * Zeus suppresses the transcript copy while it is on (see index.ts), so the
 * reasoning lives in one place. Hidden by default (Ctrl+T), hidden below
 * `THINKING.minTermWidth`; follows the newest line, pages back on wheel/page keys.
 */
import type { ExtensionContext, Theme } from "@earendil-works/pi-coding-agent";
import { matchesKey, truncateToWidth, wrapTextWithAnsi } from "@earendil-works/pi-tui";
import { THINKING, HEADER_ROWS, ZEUS } from "../config.ts";
import { state } from "../state.ts";
import { padTo } from "../helpers/utils.ts";

/** One framed row: left border, padded content, right border. */
const frame = (theme: Theme, content: string, width: number): string => {
	const inner = Math.max(0, width - 2);
	return theme.fg("border", "│") + padTo(content, inner) + theme.fg("border", "│");
};

/** Top border carrying the title, and how far back the view is scrolled. */
function topBorder(theme: Theme, width: number, scroll: number): string {
	const label = scroll > 0 ? ` thinking ↑${scroll} ` : " thinking ";
	const line =
		theme.fg("border", "╭") +
		theme.fg("muted", label) +
		theme.fg("border", "─".repeat(Math.max(0, width - label.length - 2)) + "╮");
	return truncateToWidth(line, width);
}

/**
 * The panel: title border, the tail of the buffered reasoning, bottom border.
 * exactly that many rows; alone, thinking fills the column (newest lines win).
 */
export function thinkingLines(theme: Theme, width: number): string[] {
	const termHeight = state.termHeight || 24;
	const total = Math.max(3, termHeight - HEADER_ROWS - THINKING.bottomReserve);
	const bodyRows = total - 2;
	const inner = Math.max(1, width - 2);

	const text = state.thinkingText.replace(/\s+$/, "");
	const wrapped = text ? wrapTextWithAnsi(text, inner) : [];

	state.thinkingBodyRows = bodyRows;
	state.thinkingMaxScroll = Math.max(0, wrapped.length - bodyRows);
	const scroll = Math.min(state.thinkingScroll, state.thinkingMaxScroll);
	const end = Math.max(0, wrapped.length - scroll);
	const shown = wrapped.slice(Math.max(0, end - bodyRows), end);

	const body = shown.map((line) => frame(theme, " " + truncateToWidth(line, Math.max(0, inner - 1)), width));
	while (body.length < bodyRows) {
		const placeholder = body.length === 0 && !text ? theme.fg("dim", " waiting for thinking ") : "";
		body.push(frame(theme, placeholder, width));
	}

	const bottom = truncateToWidth(theme.fg("border", "╰" + "─".repeat(Math.max(0, width - 2)) + "╯"), width);
	return [topBorder(theme, width, scroll), ...body, bottom];
}

let closePanel: (() => void) | undefined;

/** True while the panel overlay is mounted. */
export function thinkingPanelOpen(): boolean {
	return closePanel !== undefined;
}

let unbindScroll: (() => void) | undefined;

/**
 * Mount the panel as a non-capturing top-right overlay at `THINKING.width`.
 * so the editor keeps the keyboard: scrolling goes through the global input
 * listener below, the wheel through `handleMouse`.
 */
export function installThinkingPanel(ctx: ExtensionContext): void {
	if (closePanel) return;
	const scrollTo = (next: number): void => {
		state.thinkingScroll = Math.max(0, Math.min(state.thinkingMaxScroll, next));
		state.tui?.requestRender();
	};
	const scrollBy = (lines: number): void => scrollTo(state.thinkingScroll + lines);
	// Runs before the focused component; only page keys are taken, so typing and
	// the editor's own up/down/home/end keep working.
	unbindScroll = ctx.ui.onTerminalInput((data) => {
		if (!state.thinkingVisible) return undefined;
		const page = Math.max(1, state.thinkingBodyRows - 1);
		if (matchesKey(data, "pageUp") || matchesKey(data, "ctrl+pageUp")) scrollBy(page);
		else if (matchesKey(data, "pageDown") || matchesKey(data, "ctrl+pageDown")) scrollBy(-page);
		else if (matchesKey(data, "ctrl+home")) scrollTo(Number.MAX_SAFE_INTEGER);
		else if (matchesKey(data, "ctrl+end")) scrollTo(0);
		else return undefined;
		return { consume: true };
	});
	void ctx.ui
		.custom<void>(
			(tui, theme, _keybindings, done) => {
				state.tui = tui;
				closePanel = () => done(undefined);
				return {
					render: (width: number): string[] => thinkingLines(theme, width),
					invalidate() {},
					handleMouse(event) {
						if (event.type !== "wheel" || !event.wheelDelta) return undefined;
						scrollBy(-event.wheelDelta);
						return { handled: true };
					},
				};
			},
			{
				overlay: true,
				overlayOptions: {
					anchor: "top-right",
					width: THINKING.width,
					margin: { top: HEADER_ROWS, bottom: THINKING.bottomReserve },
					maxHeight: "100%",
					nonCapturing: true,
					visible: (width: number, height: number) => {
						state.termHeight = height;
						state.thinkingVisible = width >= THINKING.minTermWidth;
						return state.thinkingVisible;
					},
				},
			},
		)
		.catch(() => {
			closePanel = undefined;
			unbindScroll?.();
			unbindScroll = undefined;
		});
}

/** Close the panel overlay, if it is open. */
export function closeThinkingPanel(): void {
	closePanel?.();
	closePanel = undefined;
	state.thinkingVisible = false;
	unbindScroll?.();
	unbindScroll = undefined;
}

/** A new run starts: the panel shows only this run's reasoning, from the top. */
export function beginThinkingRun(): void {
	state.thinkingText = "";
	state.thinkingScroll = 0;
}

/** Append a streamed reasoning delta, keeping the buffer bounded to its tail. */
export function appendThinking(delta: string): void {
	const next = state.thinkingText + delta;
	state.thinkingText = next.length > THINKING.maxChars ? next.slice(next.length - THINKING.maxChars) : next;
}

/** Authoritative content once the block ends. */
export function setThinking(content: string): void {
	state.thinkingText = content;
}




/**
 * Ctrl+T opens/closes the panel through a global input hook (pi reserves the
 * shortcut for extensions, so registerShortcut is not an option). The hook is
 * bound per session — session_start rebinds over the previous one, and it dies
 * with the session on shutdown.
 */
let unbindHook: (() => void) | undefined;

export function bindThinkingToggle(ctx: ExtensionContext): void {
	unbindHook?.();
	unbindHook = ctx.ui.onTerminalInput((data) => {
		if (!ZEUS.enabled) return undefined;
		if (matchesKey(data, "ctrl+t")) {
			if (thinkingPanelOpen()) closeThinkingPanel();
			else installThinkingPanel(ctx);
			state.tui?.requestRender();
			return { consume: true };
		}

		return undefined;
	});
}

/** Release the input hook — the bound session context is going away. */
export function unbindThinkingToggle(): void {
	unbindHook?.();
	unbindHook = undefined;
}

