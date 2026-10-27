/** Short pinned messages that clear themselves, and a busy spinner for long calls. */
import type { ExtensionContext, WidgetPlacement } from "@earendil-works/pi-coding-agent";
import { KEY } from "./config.ts";
import { state } from "./state.ts";

const NOTIFY: { position: WidgetPlacement; durationMs: number } = {
	position: "aboveEditor",
	durationMs: 3000,
};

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
			// stale context (session replaced); the new session has no widget to clear
		}
	}, durationMs);
}

export function clearNoticeTimer(): void {
	if (state.noticeTimer) {
		clearTimeout(state.noticeTimer);
		state.noticeTimer = undefined;
	}
}

const SPINNER = [
	"█....",
	"▓█...",
	"░▓█..",
	".░▓█.",
	"..░▓█",
	"....█",
	"...█▓",
	"..█▓░",
	".█▓░.",
	"█▓░..",
];
const BUSY_INTERVAL_MS = 100;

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

export function clearBusy(): void {
	if (state.busyTimer) {
		clearInterval(state.busyTimer);
		state.busyTimer = undefined;
	}
	try {
		state.busyUi?.setWidget(KEY.busy, undefined);
	} catch {
		// stale context; the new session has no widget to clear
	}
	state.busyUi = undefined;
}
