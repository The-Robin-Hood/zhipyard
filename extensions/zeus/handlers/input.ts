import type { AgentEndEvent, ExtensionAPI, ExtensionContext, InputEvent } from "@earendil-works/pi-coding-agent";
import { FLUSH_KEY, SESSION_NAMER } from "../config";
import { conversationSize, generateSessionName, messageText, tailDigest } from "../helpers/sessionName";
import { state } from "../state";
import { busyStart, clearBusy, zNotify } from "../ui/notifier";

/**
 * When a session may be named.
 *
 * A name asked for too early is worse than none: pi names a session once, and the first name is
 * what `/resume` shows forever. So a thin conversation is skipped, not named-and-later-fixed.
 *
 * The size test is tokens, not characters. pi already counts them, tool results included, and a
 * reply that ran ten tool calls is substantial even when every word of it is prose about the tools.
 * Character counts were the first attempt and they undercount exactly those turns.
 *
 * The hook that fires is not a reliable "turn N" marker — `input` sees the branch without the
 * message that triggered it, `agent_end` sees it depending on when the entry lands — so the gate
 * depends only on the conversation, and both hooks may call it. `namingInFlight` and the name
 * check make the second call a no-op.
 */
function enough(ctx: ExtensionContext): boolean {
	const { user } = conversationSize(ctx);
	if (user === 0) return false;
	if (user >= SESSION_NAMER.forceAt) return true;
	const tokens = ctx.getContextUsage()?.tokens;
	return tokens !== null && tokens !== undefined && tokens >= SESSION_NAMER.minTokens;
}

function nameNow(pi: ExtensionAPI, ctx: ExtensionContext, digest?: string): void {
	const generation = state.sessionGeneration;
	state.namingInFlight = true;
	busyStart(ctx, "naming session");
	generateSessionName(ctx, digest)
		.then(({ err, name }) => {
			// The session may be replaced while the namer thinks; its ctx is dead then.
			if (state.sessionGeneration !== generation) return;
			if (err) {
				ctx.ui.notify(err, "warning");
				return;
			}

			try {
				pi.setSessionName(name);
			} catch (error) {
				// `-p` tears the extension runner down before this lands; the name cannot be set
				// anywhere then, so the failure is logged and not rethrown into the exit path.
				if (process.env.FL_DEBUG) console.error("frontliner: naming skipped:", (error as Error).message);
				return;
			}
			pi.appendEntry(FLUSH_KEY, { name });
			zNotify(ctx, `Named: ${name}`);
		})
		.finally(() => {
			state.namingInFlight = false;
			clearBusy();
		});
}

export function zOnInput(pi: ExtensionAPI, event: InputEvent, ctx: ExtensionContext) {
	const text = event.text?.trim();
	if (!text || text.startsWith("/")) return;
	if (state.namingInFlight || pi.getSessionName()) return;

	// The opening message is the only context there is, so it is judged on its own.
	if (!state.sawSessionInput) {
		state.sawSessionInput = true;
		if (text.length < SESSION_NAMER.minChars) return;
	}

	if (enough(ctx)) nameNow(pi, ctx);
}

/** Catches the turn that finally crosses the bar, including the reply the hook above could not see. */
export function zOnAgentEnd(pi: ExtensionAPI, event: AgentEndEvent, ctx: ExtensionContext) {
	if (state.namingInFlight || pi.getSessionName() || !enough(ctx)) return;
	// Trimmed to the same tail cap as the branch digest: the raw run can be large, and it is
	// mostly tool output a namer does not need.
	const reply = tailDigest(event.messages);
	nameNow(pi, ctx, reply || undefined);
}
