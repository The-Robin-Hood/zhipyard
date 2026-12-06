/** The non-bar slots, and install/restore for the whole layout. */
import type { ExtensionContext } from "@earendil-works/pi-coding-agent";
import { closeThinkingPanel } from "./thinking.ts";
import { KEY, ZEUS } from "../config.ts";
import { markThemeAdopted, themeAdopted } from "../store.ts";
import { installHeader, uninstallHeader } from "./header.ts";
import {
	installFooter,
	installMinimalSetup,
	uninstallFooter,
	uninstallMinimalSetup,
} from "./footer";

/** Adopt-once: claim ZEUS.theme while the active theme is still pi's default.
 * setTheme persists the choice, so any later theme the user picks — including a
 * revert to `system` — is theirs, and the marker stops zeus from ever re-claiming.
 * The marker is a file, not a session section: a section only spans one session, so a
 * new session could not see it and re-claimed a theme the user had already reverted. */
export function adoptTheme(ctx: ExtensionContext): void {
	if (!ZEUS.theme || themeAdopted()) return;
	if (ctx.ui.theme.name !== "system") return;
	if (ctx.ui.setTheme(ZEUS.theme).success) markThemeAdopted();
}

export function installZLayout(ctx: ExtensionContext): void {
	closeThinkingPanel();
	adoptTheme(ctx);
	if (ZEUS.header) installHeader(ctx);

	if (ZEUS.footer) installFooter(ctx.ui);

	if (ZEUS.minimal) installMinimalSetup(ctx.ui);
}

/** Hand every zeus-owned slot back to pi. Idempotent. */
export function restoreDefaultLayout(ctx: ExtensionContext): void {
	uninstallHeader(ctx.ui);
	uninstallFooter(ctx.ui);
	uninstallMinimalSetup(ctx.ui);

	closeThinkingPanel();
	ctx.ui.setWidget(KEY.notice, undefined);
}
