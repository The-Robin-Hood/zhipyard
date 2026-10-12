/** Short pinned messages that clear themselves. */
import type { ExtensionContext } from "@earendil-works/pi-coding-agent";
import { KEY, NOTIFY } from "./config.ts";
import { state } from "./state.ts";

/**
 * Show a short message in a pinned row for `durationMs`, then remove it.
 * This replaces `ctx.ui.notify`, which always writes into the transcript.
 */
export function atlasNotify(ctx: ExtensionContext, message: string, durationMs = NOTIFY.durationMs): void {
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