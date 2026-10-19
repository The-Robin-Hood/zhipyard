/** The non-bar slots, and install/restore for the whole layout. */
import type { ExtensionContext, ReadonlyFooterDataProvider, Theme } from "@earendil-works/pi-coding-agent";
import type { Component, TUI } from "@earendil-works/pi-tui";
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

/** Slot: footer (pinned bottom). `footerData` exposes git branch + extension statuses. */
function footerFactory(): (tui: TUI, theme: Theme, footerData: ReadonlyFooterDataProvider) => Component {
	return (_tui, _theme, _footerData) => ({
		render: (_width: number): string[] => [],
		invalidate() {},
	});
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