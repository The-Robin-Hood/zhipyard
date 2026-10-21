/**
 * The forge as tools: the model drives the workers, the human only watches.
 *
 * A slash command is a human affordance; a tool is what the model can call.
 * So spawn, wait, intervene and kill live here — the human keeps /halt and
 * /allow (the escape hatch when an approval dialog is missed).
 *
 * Everything a worker says arrives over the bus as mail (see wire.ts): no
 * screen scraping anywhere, so a worker's answer reaches the model as clean
 * text, exactly as the worker wrote it.
 */
import { Type } from "@earendil-works/pi-ai";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import * as bus from "./bus.ts";
import { HEPHAESTUS } from "./config.ts";
import { watchAgent } from "./control.ts";
import {
	drainMail,
	forget,
	freshMail,
	haltSlave,
	isWaiting,
	sendTo,
	setWaiting,
	slaveAlive,
	spawnSlave,
	type MailEvent,
} from "./wire.ts";

/** Shells: a pane still running one has not booted its worker yet. */
const SHELLS = ["bash", "sh", "zsh", "fish", "tmux", "login", "su"];

const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));
const ok = (text: string) => ({ content: [{ type: "text" as const, text }], details: {} });
const bad = (text: string) => ({ content: [{ type: "text" as const, text }], details: {}, isError: true });

/** Wait for a worker's next message; null on timeout or abort. */
async function nextMail(agent: string, timeoutMs: number, signal?: AbortSignal): Promise<MailEvent[] | null> {
	const until = Date.now() + timeoutMs;
	setWaiting(agent, true);
	try {
		for (;;) {
			const mail = freshMail(agent);
			if (mail.length) return mail;
			// a dead worker never answers — fail now, not after the timeout
			if (!slaveAlive(agent)) return null;
			if (signal?.aborted || Date.now() > until) return null;
			await sleep(1500);
		}
	} finally {
		setWaiting(agent, false);
	}
}

/** One mail, as the model should read it. */
const render = (m: MailEvent): string =>
	m.kind === "ask"
		? `[${m.agent} is blocked: it needs approval to use ${m.tool}${m.detail ? `: ${m.detail}` : ""}. The human was asked in the TUI — do not approve it yourself, wait for their verdict and call forge_wait again.]`
		: `[${m.agent}] ${m.text ?? ""}`;

/** Wait until the worker's pane is running pi, not a shell. */
async function waitUntilRunning(agent: string, timeoutMs: number): Promise<boolean> {
	const until = Date.now() + timeoutMs;
	for (;;) {
		const pane = bus.panes().find((p) => p.session === agent);
		if (!pane) return false; // gone
		if (pane.command && !SHELLS.includes(pane.command)) return true;
		if (Date.now() > until) return false;
		await sleep(500);
	}
}

/** Register the forge's model-facing tools. Dispatcher side only. */
export function registerForgeTools(pi: ExtensionAPI): void {
	pi.registerTool({
		name: "forge_dispatch",
		label: "Dispatch",
		description:
			"Spawn a worker on the forge bus (or reuse a live one) and send it a task. The answer comes back over the bus — collect it with forge_wait.",
		parameters: Type.Object({
			agent: Type.String({ description: "Worker name — its session on the bus." }),
			task: Type.String({ description: "What the worker should do." }),
			model: Type.Optional(Type.String({ description: "Model for a fresh worker (default: the forge's)." })),
		}),
		async execute(_id, params) {
			const agent = params.agent.trim();
			const task = params.task.trim();
			if (!agent || !task) return bad("forge_dispatch needs an agent and a task");
			const spawn = !slaveAlive(agent);
			if (spawn && !spawnSlave(agent, process.cwd(), params.model ?? HEPHAESTUS.model)) {
				return bad(`could not spawn ${agent} on ${HEPHAESTUS.socket}`);
			}
			if (spawn && !(await waitUntilRunning(agent, 60_000))) {
				return bad(`${agent} did not come up on the bus`);
			}
			if (!sendTo(agent, task)) return bad(`could not reach ${agent}`);
			watchAgent(agent); // its mail becomes notices for the human
			return ok(
				`task sent to ${agent}. Its answer arrives over the bus — call forge_wait("${agent}") to collect it.`,
			);
		},
	});

	pi.registerTool({
		name: "forge_wait",
		label: "Wait for a worker",
		description:
			"Wait for a worker's next message and return it in full. Blocks until the worker answers, the timeout expires, or the run is aborted.",
		parameters: Type.Object({
			agent: Type.String({ description: "Worker name." }),
			timeoutSeconds: Type.Optional(Type.Number({ description: "How long to wait. Default 120, max 600." })),
		}),
		async execute(_id, params, signal) {
			const agent = params.agent.trim();
			if (!agent) return bad("forge_wait needs an agent");
			const seconds = Math.min(600, Math.max(5, params.timeoutSeconds ?? 120));
			const mail = await nextMail(agent, seconds * 1000, signal);
			if (!mail) {
				return slaveAlive(agent)
					? bad(`no message from ${agent} within ${seconds}s`)
					: bad(`${agent} is gone — it died (wrong model id? no auth? it needs PI_CODING_AGENT_DIR?)`);
			}
			return ok(mail.map(render).join("\n\n"));
		},
	});

	pi.registerTool({
		name: "forge_intervene",
		label: "Intervene",
		description: "Type a message into a live worker — it arrives as that worker's next user message.",
		parameters: Type.Object({
			agent: Type.String({ description: "Worker name." }),
			text: Type.String({ description: "What to say to the worker." }),
		}),
		async execute(_id, params) {
			const agent = params.agent.trim();
			const text = params.text.trim();
			if (!agent || !text) return bad("forge_intervene needs an agent and text");
			if (!slaveAlive(agent)) return bad(`${agent} is not on the bus`);
			if (!sendTo(agent, text)) return bad(`could not reach ${agent}`);
			return ok(`sent to ${agent}: ${text.slice(0, 200)}`);
		},
	});

	pi.registerTool({
		name: "forge_kill",
		label: "Kill a worker",
		description: "Kill a worker session on the bus.",
		parameters: Type.Object({ agent: Type.String({ description: "Worker name." }) }),
		async execute(_id, params) {
			const agent = params.agent.trim();
			if (!agent) return bad("forge_kill needs an agent");
			if (!haltSlave(agent)) return bad(`${agent} was not on the bus`);
			forget(agent);
			return ok(`killed ${agent}`);
		},
	});
}
