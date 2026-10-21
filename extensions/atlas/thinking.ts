/**
 * thinking — routes the model's reasoning into a right-hand overlay panel.
 *
 * Atlas suppresses the transcript copy while it is on (see index.ts), so the
 * reasoning lives in exactly one place. The panel is hidden by default and
 * toggled with Ctrl+T; it fills the column between the top bar and the footer,
 * and stays hidden on terminals narrower than `THINKING.minTermWidth`.
 *
 * It follows the newest line while streaming; paging up (or the mouse wheel)
 * scrolls back through everything the run has produced.
 */
import type { ExtensionContext, Theme } from "@earendil-works/pi-coding-agent";
import { matchesKey, truncateToWidth, visibleWidth, wrapTextWithAnsi } from "@earendil-works/pi-tui";
import { BAR_ROWS } from "./brand.ts";
import { WATCHER, THINKING } from "./config.ts";
import { watcherOverlayRows } from "./watcher.ts";
import { state } from "./state.ts";

/** Rows the pinned top bar occupies: top border, bar rows, bottom border. */
const TOP_BAR_HEIGHT = BAR_ROWS + 2;

const padTo = (s: string, w: number): string => s + " ".repeat(Math.max(0, w - visibleWidth(s)));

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
 * Shares the right column with the watcher panel when that is open: the watcher is
 * docked above the footer at WATCHER.heightPct of the terminal, so thinking
 * shrinks by exactly that many rows; alone, thinking fills the column
 * (newest lines win).
 */
export function thinkingLines(theme: Theme, width: number): string[] {
	const termHeight = state.termHeight || 24;
	const watcherRows = WATCHER.placement === "left" && state.watcher.mode !== "closed" ? watcherOverlayRows() : 0;
	const total = Math.max(3, termHeight - TOP_BAR_HEIGHT - THINKING.bottomReserve - watcherRows);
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
 * No-op while already open. When the watcher panel opens or closes, index.ts
 * re-mounts thinking so its height accounts for the docked watcher column.
 *
 * Non-capturing so the editor keeps the keyboard: the panel scrolls through the
 * global input listener below, and the wheel through `handleMouse`.
 */
export function installThinkingPanel(ctx: ExtensionContext): void {
	if (closePanel) return;
	const scrollTo = (next: number): void => {
		state.thinkingScroll = Math.max(0, Math.min(state.thinkingMaxScroll, next));
		state.tui?.requestRender();
	};
	const scrollBy = (lines: number): void => scrollTo(state.thinkingScroll + lines);
	// Runs before the focused component. Only page keys are taken; typing and the
	// editor's own up/down/home/end keep working.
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
					margin: { top: TOP_BAR_HEIGHT, bottom: THINKING.bottomReserve },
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
