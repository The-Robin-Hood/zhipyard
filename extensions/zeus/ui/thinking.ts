/**
 * thinking — routes the model's reasoning into a right-hand overlay panel.
 * Zeus suppresses the transcript copy while it is on (see index.ts), so the
 * reasoning lives in one place. Hidden by default (Ctrl+T), hidden below
 * `THINKING.minTermWidth`; follows the newest line, pages back on wheel/page keys.
 */
import type { ExtensionContext, Theme } from "@earendil-works/pi-coding-agent";
import { getMarkdownTheme } from "@earendil-works/pi-coding-agent";
import { Markdown, matchesKey, wrapTextWithAnsi } from "@earendil-works/pi-tui";
import { THINKING, HEADER_ROWS, ZEUS } from "../config.ts";
import { state } from "../state.ts";
import { padTo } from "../helpers/utils.ts";

function frame(theme: Theme, content: string, width: number): string {
	return theme.fg("border", "│") + padTo(content, Math.max(0, width - 2)) + theme.fg("border", "│");
}

/** Markdown renderer for the panel body; follows the pi theme's md* tokens. */
let md: Markdown | undefined;

function thinkingLines(theme: Theme, width: number): string[] {
	// The overlay's available height mirrors our margin (top: HEADER_ROWS + 2, bottom:
	// bottomReserve) — claim exactly that, or maxHeight clips our bottom border off.
	const total = Math.max(3, state.termHeight - (HEADER_ROWS + 2) - THINKING.bottomReserve);
	const bodyRows = total - 2;
	const inner = Math.max(1, width - 2);
	// Content = " " + line; markdown pads its lines to the width given, so render at
	// inner - 1 and never truncate — truncateToWidth would stamp "..." on every row.
	const contentW = Math.max(1, inner - 1);

	const text = state.thinkingText.replace(/\s+$/, "");
	let wrapped: string[] = [];
	if (text) {
		try {
			md ??= new Markdown("", 0, 0, getMarkdownTheme());
			md.setText(text);
			wrapped = md.render(contentW);
		} catch {
			wrapped = wrapTextWithAnsi(text, contentW); // half-written markdown must never close the panel
		}
	}

	state.thinkingBodyRows = bodyRows;
	state.thinkingMaxScroll = Math.max(0, wrapped.length - bodyRows);
	// Write the clamp back: a display-only clamp left `thinkingScroll` above the new maximum
	// after the buffer shrank, so the first N scroll presses looked dead.
	const scroll = Math.min(state.thinkingScroll, state.thinkingMaxScroll);
	state.thinkingScroll = scroll;
	const shown = wrapped.slice(Math.max(0, wrapped.length - scroll - bodyRows), wrapped.length - scroll);

	const body = shown.map((line) => frame(theme, " " + line, width));
	while (body.length < bodyRows) {
		const placeholder = body.length === 0 && !text ? theme.fg("dim", " waiting for thinking ") : "";
		body.push(frame(theme, placeholder, width));
	}

	const label = scroll > 0 ? ` thinking ↑${scroll} ` : " thinking ";
	const top = [
		theme.fg("border", "╭"),
		theme.fg("muted", label),
		theme.fg("border", "─".repeat(Math.max(0, width - label.length - 2)) + "╮"),
	].join("");
	const bottom = theme.fg("border", "╰" + "─".repeat(Math.max(0, width - 2)) + "╯");
	return [top, ...body, bottom];
}

/** Panel overlay lifecycle: mounted (with its scroll unbind) or closed. */
let closePanel: (() => void) | undefined;
let unbindScroll: (() => void) | undefined;

function teardownPanel(): void {
	closePanel = undefined;
	unbindScroll?.();
	unbindScroll = undefined;
	state.thinkingVisible = false;
}

/** Open the panel: a non-capturing top-right overlay; the editor keeps the
 * keyboard — page keys go through the global input hook, the wheel through
 * handleMouse. */
function installThinkingPanel(ctx: ExtensionContext): void {
	if (closePanel) return;
	const scroll = (lines: number): void => {
		state.thinkingScroll = Math.max(0, Math.min(state.thinkingMaxScroll, state.thinkingScroll + lines));
		state.tui?.requestRender();
	};

	unbindScroll = ctx.ui.onTerminalInput((data) => {
		if (!state.thinkingVisible) return undefined;
		const page = Math.max(1, state.thinkingBodyRows - 1);
		if (matchesKey(data, "pageUp") || matchesKey(data, "ctrl+pageUp")) scroll(page);
		else if (matchesKey(data, "pageDown") || matchesKey(data, "ctrl+pageDown")) scroll(-page);
		else if (matchesKey(data, "ctrl+home")) scroll(Number.MAX_SAFE_INTEGER);
		else if (matchesKey(data, "ctrl+end")) scroll(-Number.MAX_SAFE_INTEGER);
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
						scroll(-event.wheelDelta);
						return { handled: true };
					},
				};
			},
			{
				overlay: true,
				overlayOptions: {
					anchor: "top-right",
					width: THINKING.width,
					margin: { top: HEADER_ROWS+2, bottom: THINKING.bottomReserve },
					maxHeight: "100%",
					nonCapturing: true,
					visible: (width: number, height: number) => {
						state.termHeight = height;
						state.thinkingVisible = width >= THINKING.minTermWidth;
						return state.thinkingVisible;
					},
				},
			},
		);
}

export function closeThinkingPanel(): void {
	closePanel?.();
	teardownPanel();
}

export function beginThinkingRun(): void {
	state.thinkingText = "";
	state.thinkingScroll = 0;
}

export function appendThinking(delta: string): void {
	const next = state.thinkingText + delta;
	state.thinkingText = next.length > THINKING.maxChars ? next.slice(next.length - THINKING.maxChars) : next;
}

export function setThinking(content: string): void {
	state.thinkingText = content;
}

let unbindHook: (() => void) | undefined;

export function bindThinkingToggle(ctx: ExtensionContext): void {
	unbindHook?.();
	unbindHook = ctx.ui.onTerminalInput((data) => {
		if (!ZEUS.enabled) return undefined;
		if (matchesKey(data, "ctrl+t")) {
			if (closePanel) closeThinkingPanel();
			else installThinkingPanel(ctx);
			state.tui?.requestRender();
			return { consume: true };
		}

		return undefined;
	});
}

export function unbindThinkingToggle(): void {
	unbindHook?.();
	unbindHook = undefined;
}

