/** The non-bar slots, and install/restore for the whole layout. */
import { type ExtensionContext } from "@earendil-works/pi-coding-agent";
import { closeThinkingPanel } from "./thinking.ts";
import { KEY, ZEUS } from "../config.ts";
import { installHeader, uninstallHeader } from "./header.ts";
import {
	installFooter,
	installMinimalSetup,
	uninstallFooter,
	uninstallMinimalSetup,
} from "./footer";

export function installZLayout(ctx: ExtensionContext): void {
	closeThinkingPanel();
	if (ZEUS.header) installHeader(ctx);

	if (ZEUS.footer) installFooter(ctx.ui);

	if (ZEUS.minimal) installMinimalSetup(ctx.ui);
}

/** Hand every atlas-owned slot back to pi. Idempotent. */
export function restoreDefaultLayout(ctx: ExtensionContext): void {
	uninstallHeader(ctx.ui);
	uninstallFooter(ctx.ui);
	uninstallMinimalSetup(ctx.ui);

	closeThinkingPanel();
	ctx.ui.setWidget(KEY.notice, undefined);
}
