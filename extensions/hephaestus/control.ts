/**
 * The dispatcher's human side: the notices for what a worker said, the dialog
 * for what it needs, and the two commands a human may still want (/halt to
 * kill a worker, /allow to answer a missed approval).
 *
 * The model drives the forge through tools (see tools.ts) — a command is a
 * human affordance, a tool is what the model can call.
 */
import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import { atlasNotify } from "../atlas/notify.ts";
import { HEPHAESTUS } from "./config.ts";
import { armWaiter, drainMail, haltSlave, isWaiting, sendTo, slaveAlive, type MailEvent } from "./wire.ts";

interface Agent {
	cursor: number; // mail files already handled (mailbox is append-only)
	spawnedAt: number;
}

const agents = new Map<string, Agent>();

/** The session context: notices and approval dialogs need its UI. */
let sessionCtx: ExtensionContext | undefined;

/** The session API: waking the model after a verdict needs it. */
let api: ExtensionAPI | undefined;

const firstLine = (text: string | undefined): string =>
	(text ?? "").split("\n").find((l) => l.trim())?.slice(0, 160) ?? "(no text)";

/**
 * A worker hit a guarded tool: ask the human, then relay the verdict. The
 * guard's input hook turns `forge:allow <tool>` into a pass for the retry; a
 * refusal reaches the model as a plain message, so it continues without it.
 */
async function askHuman(ctx: ExtensionContext, m: MailEvent): Promise<void> {
	const detail = m.detail ? `\n\n${m.detail}` : "";
	const allowed = await ctx.ui.confirm(
		`hephaestus · ${m.agent}`,
		`${m.agent} wants to use ${m.tool}${detail}\n\nAllow it?`,
	);
	const verdict = allowed
		? `forge:allow ${m.tool} — approved by the dispatcher; continue the task.`
		: `forge:deny ${m.tool} — refused by the dispatcher; do not retry it, continue without it.`;
	sendTo(m.agent, verdict);
	atlasNotify(ctx, allowed ? `hephaestus ▸ ${m.agent} may use ${m.tool}` : `hephaestus ▸ ${m.agent} denied ${m.tool}`);
	// wake the model — but only if it gave up waiting: a model already blocked in
	// forge_wait collects the answer by itself
	if (isWaiting(m.agent)) return;
	try {
		await api?.sendUserMessage(
			allowed
				? `The human allowed ${m.agent} to use ${m.tool}. The worker was resumed — call forge_wait("${m.agent}") to collect its answer.`
				: `The human refused ${m.agent}'s use of ${m.tool}. The worker was told to continue without it — call forge_wait("${m.agent}") to collect its answer.`,
			{ deliverAs: "followUp" },
		);
	} catch {
		/* stale session: the human can ask the model again */
	}
}

/** Handle fresh mail, then sleep on the wire again. */
function drain(agent: string): void {
	const ctx = sessionCtx;
	if (!ctx) return;
	try {
		const state = agents.get(agent);
		if (!state) return;
		const mail = drainMail(agent);
		const fresh = mail.slice(state.cursor);
		// Silent wake = the bus child died (no server, dropped signal): re-arm gently.
		if (!fresh.length) {
			setTimeout(() => armWaiter(agent, () => drain(agent)), 1500);
			return;
		}
		state.cursor = mail.length;
		for (const m of fresh) {
			if (m.kind === "idle") atlasNotify(ctx, `hephaestus ▸ ${m.agent}: ${firstLine(m.text)}`);
			if (m.kind === "ask") void askHuman(ctx, m).catch(() => {});
		}
		armWaiter(agent, () => drain(agent));
	} catch {
		// A waiter can wake after /reload or a session swap, when its captured ctx
		// is stale — pi throws on stale use and an uncaught throw here kills pi
		// (crashes.json 2026-10-21T05:09:08). Swallow, and do NOT re-arm: the old
		// controller fades out and the live one re-arms on its next dispatch.
	}
}

/** Watch a worker: its mail becomes notices, its asks become dialogs. */
export function watchAgent(agent: string): void {
	const state = agents.get(agent) ?? { cursor: 0, spawnedAt: 0 };
	agents.set(agent, state);
	armWaiter(agent, () => drain(agent));
}

/** Register the dispatcher's human side. Master-only: skipped inside forge-socket panes. */
export function registerDispatcher(pi: ExtensionAPI): void {
	api = pi;
	pi.on("session_start", (_event, ctx) => {
		sessionCtx = ctx;
	});

	pi.registerCommand("halt", {
		description: "hephaestus: kill a worker pane (/halt <agent>)",
		handler: async (args, ctx) => {
			const agent = args.trim().split(/\s+/)[0] ?? "";
			if (!agent) {
				atlasNotify(ctx, "usage: /halt <agent>");
				return;
			}
			atlasNotify(ctx, haltSlave(agent) ? `hephaestus ▸ ${agent} halted` : `hephaestus: ${agent} was not on the socket`);
			agents.delete(agent);
		},
	});

	pi.registerCommand("allow", {
		description: "hephaestus: approve a guarded tool (/allow <agent> <tool>)",
		handler: async (args, ctx) => {
			const [agent, tool] = args.trim().split(/\s+/);
			if (!agent || !tool) {
				atlasNotify(ctx, "usage: /allow <agent> <tool>");
				return;
			}
			if (!slaveAlive(agent)) {
				atlasNotify(ctx, `hephaestus: ${agent} is not on the socket`);
				return;
			}
			// Doubles as the wake-up message: the guard's input hook reads the permit.
			sendTo(agent, `forge:allow ${tool} — approved by the dispatcher; continue the task.`);
			atlasNotify(ctx, `hephaestus ▸ ${agent} may use ${tool}`);
		},
	});
}
