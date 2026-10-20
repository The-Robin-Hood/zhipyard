/** Short pinned messages that clear themselves, and a busy spinner for long calls. */
import type { ExtensionContext } from "@earendil-works/pi-coding-agent";
import { KEY, NOTIFY } from "./config.ts";
import { state } from "./state.ts";

/**
 * Show a short message in a pinned row for `durationMs`, then remove it.
 * This replaces `ctx.ui.notify`, which always writes into the transcript.
 */
export function atlasNotify(
	ctx: ExtensionContext,
	message: string,
	durationMs = NOTIFY.durationMs,
): void {
	if (ctx.mode !== "tui") return;
	const { ui } = ctx;
	if (state.noticeTimer) clearTimeout(state.noticeTimer);
	ui.setWidget(KEY.notice, [message], { placement: NOTIFY.position });
	state.noticeTimer = setTimeout(() => {
		state.noticeTimer = undefined;
		try {
			ui.setWidget(KEY.notice, undefined);
		} catch {
			// Context went stale (session replaced); the new session has no widget to clear.
		}
	}, durationMs);
}

/** Cancel a pending notice timeout. Called on session shutdown. */
export function clearNoticeTimer(): void {
	if (state.noticeTimer) {
		clearTimeout(state.noticeTimer);
		state.noticeTimer = undefined;
	}
}

const SPINNER = [
	"█▓░····",
	"·█▓░···",
	"··█▓░··",
	"···█▓░·",
	"····█▓░",
	"···░▓█·",
	"··░▓█··",
	"·░▓█···",
	"░▓█····",
	"·░▓█···",
	"··░▓█··",
	"···░▓█·",
];
const BUSY_INTERVAL_MS = 100;

/**
 * Animated busy row above the editor, until `clearBusy()`. Unlike a notice it
 * has no fixed duration: it runs exactly as long as the awaited call does.
 */
export function busyStart(ctx: ExtensionContext, message: string): void {
	if (ctx.mode !== "tui") return;
	clearBusy();
	state.busyUi = ctx.ui;
	let frame = 0;
	const draw = (): void => {
		try {
			state.busyUi?.setWidget(
				KEY.busy,
				[ctx.ui.theme.fg("muted", `${SPINNER[frame++ % SPINNER.length]} ${message}…`)],
				{ placement: NOTIFY.position },
			);
		} catch {
			clearBusy(); // context went stale (session replaced)
		}
	};
	draw();
	state.busyTimer = setInterval(draw, BUSY_INTERVAL_MS);
}

/** Stop the busy row. Safe when nothing is running. */
export function clearBusy(): void {
	if (state.busyTimer) {
		clearInterval(state.busyTimer);
		state.busyTimer = undefined;
	}
	try {
		state.busyUi?.setWidget(KEY.busy, undefined);
	} catch {
		// Context went stale; the new session has no widget to clear.
	}
	state.busyUi = undefined;
}
