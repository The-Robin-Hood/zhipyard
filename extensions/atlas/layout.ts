/** The non-bar slots, and install/restore for the whole layout. */
import { homedir } from "node:os";
import type { ExtensionContext, ReadonlyFooterDataProvider, Theme } from "@earendil-works/pi-coding-agent";
import type { Component, TUI } from "@earendil-works/pi-tui";
import { truncateToWidth } from "@earendil-works/pi-tui";
import { closeTopBar, installBarSpacer, installTopBar } from "./bar.ts";
import { KEY, ATLAS } from "./config.ts";
import { state } from "./state.ts";

/** Slot: widget pinned above the editor. */
function aboveEditorWidget(): (tui: TUI, theme: Theme) => Component {
	return (tui, _theme) => {
		state.tui = tui;
		return {
			render: (_width: number): string[] => [],
			invalidate() {},
		};
	};
}

/** Slot: widget pinned below the editor. */
function belowEditorWidget(): (tui: TUI, theme: Theme) => Component {
	return (_tui, _theme) => ({
		render: (_width: number): string[] => [],
		invalidate() {},
	});
}

/** Home-relative path, so the bar stays short. */
const shortenCwd = (cwd: string): string => {
	const home = homedir();
	return home && cwd.startsWith(home) ? `~${cwd.slice(home.length)}` : cwd;
};

/**
 * One-line bottom bar: cwd, model, thinking level, and per-M rates.
 * Rates are athena's chosen-upstream rates when billed; the model's catalog rates fill in before that.
 */
function footerLine(theme: Theme, width: number): string[] {
	const sep = theme.fg("dim", "  •  ");
	const parts: string[] = [];
	if (state.cwd) parts.push(theme.fg("accent", shortenCwd(state.cwd)));
	if (state.model?.name) parts.push(theme.fg("text", state.model.name));
	if (state.thinking) parts.push(theme.fg("muted", `thinking: ${state.thinking}`));

	const rates = state.pricing;
	const fallback = state.model?.rates;
	const input = rates?.input ?? fallback?.input;
	const output = rates?.output ?? fallback?.output;
	if (input != null && output != null) {
		const label = rates?.label ?? state.model?.provider ?? "";
		parts.push(theme.fg("dim", ` $${input.toFixed(2)}/M ·  $${output.toFixed(2)}/M${label ? ` (${label})` : ""}`));
	}
	const line1 = truncateToWidth(parts[0], width);
	const line2 = truncateToWidth([parts[1], parts[2]].join(sep), width);
	const line3 = truncateToWidth(parts[3] ?? "", width);
	return [line1,line2,line3];
}

/** Slot: footer (pinned bottom). Shows cwd, model, thinking level, and per-M rates. */
function footerFactory(): (tui: TUI, theme: Theme, _footerData: ReadonlyFooterDataProvider) => Component {
	return (tui, theme, _footerData) => {
		state.tui = tui;
		return {
			render: (width: number): string[] => footerLine(theme, width),
			invalidate() {},
		};
	};
}

/** Slot: status text (pinned, one short line). Return undefined to clear it. */
function statusText(): string | undefined {
	return undefined;
}

/**
 * Slot: editor (the input box).
 * Not overridden on purpose: a replacement editor must extend `CustomEditor` from
 * `@earendil-works/pi-coding-agent` and forward unhandled keys to `super.handleInput`,
 * otherwise app keybindings (escape, ctrl+d, model switch) stop working.
 */
function installEditor(ctx: ExtensionContext): void {
	if (ATLAS.editor) ctx.ui.setEditorComponent(undefined); // replace with a CustomEditor subclass
}

/** Install every slot that is switched on. */
export function installAtlas(ctx: ExtensionContext): void {
	const { ui } = ctx;
	if (ATLAS.header) {
		installBarSpacer(ctx);
		installTopBar(ctx);
	}
	if (ATLAS.aboveEditor) ui.setWidget(KEY.aboveEditor, aboveEditorWidget(), { placement: "aboveEditor" });
	if (ATLAS.belowEditor) ui.setWidget(KEY.belowEditor, belowEditorWidget(), { placement: "belowEditor" });
	if (ATLAS.footer) ui.setFooter(footerFactory());
	if (ATLAS.status) ui.setStatus(KEY.status, statusText());
	installEditor(ctx);
}

/** Hand every atlas-owned slot back to pi. Idempotent. */
export function restoreDefaults(ctx: ExtensionContext): void {
	const { ui } = ctx;
	closeTopBar();
	ui.setHeader(undefined);
	ui.setWidget(KEY.aboveEditor, undefined);
	ui.setWidget(KEY.belowEditor, undefined);
	ui.setWidget(KEY.notice, undefined);
	ui.setEditorComponent(undefined);
	ui.setFooter(undefined);
	ui.setStatus(KEY.status, undefined);
}
