/**
 * `spawn` — one foreground child session, resolved from a profile.
 *
 * Deliberately small. It decides *what* to launch — model, thinking level, frontliner mode, tools —
 * and runs it in the parent's process. Anything that must outlive the parent turn is out of scope;
 * this is a dispatcher, not a runtime. No status files, no retention, no resume.
 *
 * The SDK pieces are module exports, not methods on `pi`: an ExtensionAPI carries no
 * `createAgentSession`, no `SessionManager`, no `ModelRuntime`. Reading them off `pi` silently
 * yields undefined and the tool fails on every call.
 *
 * Two consequences of a child having no TUI, both handled here:
 *  - Nothing is visible while it runs. `onUpdate` streams a status line, so the parent's tool block
 *    shows the child's age and last action instead of going silent for minutes.
 *  - Frontliner's gates call `ctx.ui.confirm`, which returns block when there is no UI. A gated call
 *    in a child is therefore blocked *silently* — so blocked calls are counted and named in the
 *    status and the final answer, never swallowed.
 */
import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import { createAgentSession, ModelRuntime, SessionManager } from "@earendil-works/pi-coding-agent";
import { Type } from "typebox";
import { priceUsage } from "../zeus/billing.ts";
import type { ModelRef, Usage } from "../zeus/types.ts";
import { MODE_ENV } from "./childMode.ts";
import { effectiveProfiles, resolveKind, SPAWN, type SpawnProfile } from "./profiles.ts";

/** What the child is told about its own limits, so it does not claim work it never did. */
const ENVELOPE = `
You are a spawned child: one scoped task, then a final answer. Report what you did and how you
verified it, or say plainly that you could not. Never claim a check you did not run.
If a tool call is blocked by a guard, say so in your answer and name the command or path that was
blocked — the parent cannot see your tool results.
`;

interface ChildSession {
	prompt(text: string): Promise<unknown>;
	getLastAssistantText(): string | undefined;
	dispose(): void;
	sessionManager: { getEntries(): SessionEntryLike[] };
	subscribe?(listener: (event: AgentEventLike) => void): void;
	unsubscribe?(listener: (event: AgentEventLike) => void): void;
}

type SessionEntryLike = {
	type: string;
	usage?: Usage;
	message?: { role?: string; usage?: Usage };
};

/** The slice of a child event this file needs to show activity and spot a block. */
type AgentEventLike = {
	type?: string;
	toolName?: string;
	args?: { command?: string; path?: string; pattern?: string };
	result?: { content?: Array<{ text?: string }> };
	isError?: boolean;
};

type ChildResult = {
	content: Array<{ type: "text"; text: string }>;
	details: Record<string, unknown>;
	/** Set when the child failed but still reported what it spent. */
	isError?: boolean;
};

/**
 * Every profile's kind as a literal union, so the model cannot invent one and the schema documents
 * the choices. Built once at load: the profile table is static for the process.
 *
 * A kind created by `/spawn-profiles` mid-session is therefore not in the enum. It resolves (the
 * resolver reads the live table) but can only be reached by a kind the schema already allows, which
 * is what keeps the model from inventing one. Say so in AGENTS.md rather than widening this.
 */
function kindSchema() {
	const profiles = effectiveProfiles();
	const kinds = Object.keys(profiles);
	return Type.Union(
		kinds.map((kind) => Type.Literal(kind, { description: profiles[kind]?.description })),
		{ description: "What kind of work this is; decides the model, thinking level and mode" },
	);
}

export function registerSpawnTool(pi: ExtensionAPI): void {
	pi.registerTool({
		name: "spawn",
		label: "Spawn subagent",
		description:
			"Run one scoped task in a child agent with a preconfigured model, thinking level and mode. " +
			"Use for work that wants a different posture or a cheaper model than this session. " +
			"Blocks until the child finishes; progress is shown while it runs.",
		parameters: Type.Object({
			kind: kindSchema(),
			task: Type.String({ description: "The whole task for the child. It does not see this conversation." }),
		}),
		async execute(_toolCallId, params, signal, onUpdate, ctx) {
			const task = params.task.trim();
			if (!task) return failure("spawn needs a non-empty task");

			const parentModel = ctx.model ? `${ctx.model.provider}/${ctx.model.id}` : undefined;
			const resolved = resolveKind(params.kind, effectiveProfiles(), parentModel);
			if (!resolved.ok) return failure(resolved.reason);

			try {
				return await runChild(ctx, resolved, task, onUpdate, signal);
			} catch (error) {
				return failure(`spawn failed: ${error instanceof Error ? error.message : String(error)}`);
			}
		},
	});
}

/** One child, start to dispose. The mode travels as env, read by frontliner in the child. */
async function runChild(
	ctx: ExtensionContext,
	resolved: Extract<ReturnType<typeof resolveKind>, { ok: true }>,
	task: string,
	onUpdate: ((partial: ChildResult) => void) | undefined,
	signal: AbortSignal | undefined,
): Promise<ChildResult> {
	const modelRuntime = await ModelRuntime.create();
	const model = resolveModel(modelRuntime, resolved.model, ctx);
	const label = resolved.model ?? (model ? `${model.provider}/${model.id}` : "parent default");

	const started = Date.now();
	let lastAction = "starting";
	let blocked = 0;
	let lastBlock = "";

	// Seeded before construction so the child's frontliner module reads it at load.
	if (resolved.mode) process.env[MODE_ENV] = resolved.mode;
	try {
		const { session } = (await createAgentSession({
			cwd: ctx.cwd,
			modelRuntime,
			...(model ? { model } : {}),
			...(resolved.thinking ? { thinkingLevel: resolved.thinking } : {}),
			...(resolved.tools ? { tools: resolved.tools } : {}),
			// A child's transcript is not worth a session file.
			sessionManager: SessionManager.inMemory(),
		})) as unknown as { session: ChildSession };

		/** Live status: the parent's tool block re-renders on every update. */
		const emit = () => {
			onUpdate?.({
				content: [{ type: "text", text: statusLine(label, resolved, started, lastAction, blocked, lastBlock) }],
				details: { kind: resolved.kind, model: label, thinking: resolved.thinking, mode: resolved.mode, blocked },
			});
		};

		const onChildEvent = (event: AgentEventLike) => {
			if (event.type === "tool_execution_start" || event.type === "tool_execution_update") {
				lastAction = describeTool(event);
				emit();
				return;
			}
			if (event.type === "tool_execution_end" && event.isError) {
				const text = event.result?.content?.map((c) => c.text ?? "").join(" ") ?? "";
				// Frontliner's confirm-without-UI path is the silent one; name it.
				if (/frontliner:/i.test(text)) {
					blocked++;
					lastBlock = firstClause(text);
				}
				lastAction = `${describeTool(event)} blocked`;
				emit();
			}
		};

		session.subscribe?.(onChildEvent);
		emit();

		const ticker = setInterval(emit, 4000);
		const budget = SPAWN.timeoutMs;
		let timer: ReturnType<typeof setTimeout> | undefined;
		// A child that times out or is cancelled has already spent tokens the provider will bill.
		// The entries survive the race, so the failure result still carries them.
		const spent = () => {
			const usage = sumUsage(session.sessionManager.getEntries());
			return { usage, cost: priceUsage(usage, model as ModelRef | undefined) };
		};
		try {
			const timeout = new Promise<never>((_, reject) => {
				timer = setTimeout(() => reject(new Error(`child exceeded ${Math.round(budget / 1000)}s`)), budget);
			});
			const aborted = new Promise<never>((_, reject) => {
				signal?.addEventListener("abort", () => reject(new Error("spawn cancelled")), { once: true });
			});
			await Promise.race([session.prompt(`${task}\n${ENVELOPE}`), timeout, aborted]);

			const usage = sumUsage(session.sessionManager.getEntries());
			const cost = priceUsage(usage, model as ModelRef | undefined);
			const answer = session.getLastAssistantText()?.trim() || "(child produced no text)";
			const footer = [
				`— spawn ${resolved.kind} · ${label} · ${fmtDuration(Date.now() - started)}`,
				`${fmtTokens(usage)} · $${cost.toFixed(4)}${blocked > 0 ? ` · ${blocked} blocked` : ""}`,
			].join("\n");

			return {
				// `content` carries the footer as text because print mode and the model itself only read
				// text. In the TUI, zeus's tool renderer redraws it from `details` and drops this copy, so
				// the cost line never slides off the bottom of a collapsed result.
				content: [{ type: "text" as const, text: `${answer}\n\n${footer}` }],
				details: {
					kind: resolved.kind,
					model: label,
					thinking: resolved.thinking,
					mode: resolved.mode,
					usage,
					cost,
					blocked,
					durationMs: Date.now() - started,
				},
			};
		} catch (error) {
			// Timed out or cancelled: report what it spent so the child is still metered.
			const { usage, cost } = spent();
			return {
				isError: true,
				content: [{ type: "text" as const, text: `${error instanceof Error ? error.message : String(error)}` }],
				details: {
					kind: resolved.kind,
					model: label,
					thinking: resolved.thinking,
					mode: resolved.mode,
					usage,
					cost,
					blocked,
					durationMs: Date.now() - started,
				},
			};
		} finally {
			clearInterval(ticker);
			if (timer) clearTimeout(timer);
			session.unsubscribe?.(onChildEvent);
			session.dispose();
		}
	} finally {
		delete process.env[MODE_ENV];
	}
}

/** One line: what is running, how long, and what it last touched. */
function statusLine(
	label: string,
	resolved: Extract<ReturnType<typeof resolveKind>, { ok: true }>,
	started: number,
	action: string,
	blocked: number,
	lastBlock: string,
): string {
	const parts = [
		`spawn ${resolved.kind}`,
		label,
		resolved.thinking ? `thinking:${resolved.thinking}` : "",
		resolved.mode ? `mode:${resolved.mode}` : "",
		fmtDuration(Date.now() - started),
		action,
		blocked > 0 ? `${blocked} blocked${lastBlock ? ` (${lastBlock})` : ""}` : "",
	].filter(Boolean);
	return parts.join(" · ");
}

/** Tool name plus its most useful argument — the thing you would want to see. */
function describeTool(event: AgentEventLike): string {
	const name = event.toolName ?? "tool";
	const target = event.args?.command ?? event.args?.path ?? event.args?.pattern;
	if (!target) return name;
	const flat = target.replace(/\s+/g, " ").trim();
	return `${name} ${flat.length > 42 ? `${flat.slice(0, 42)}…` : flat}`;
}

function firstClause(text: string): string {
	const flat = text.replace(/\s+/g, " ").trim();
	const cut = flat.split(/[.;]\s/)[0] ?? flat;
	return cut.length > 48 ? `${cut.slice(0, 48)}…` : cut;
}

/** Sum a child's own usage. Mirrors zeus's scan, over the child's entries. */
function sumUsage(entries: SessionEntryLike[]): Usage {
	const total: Usage = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 };
	const add = (usage: Usage | undefined) => {
		if (!usage) return;
		total.input = (total.input ?? 0) + (usage.input ?? 0);
		total.output = (total.output ?? 0) + (usage.output ?? 0);
		total.cacheRead = (total.cacheRead ?? 0) + (usage.cacheRead ?? 0);
		total.cacheWrite = (total.cacheWrite ?? 0) + (usage.cacheWrite ?? 0);
	};
	for (const entry of entries) {
		if (entry.type === "usage") add(entry.usage);
		else if (entry.type === "message") {
			const role = entry.message?.role;
			if (role === "toolResult" || role === "assistant") add(entry.message?.usage);
		}
	}
	return total;
}

function fmtTokens(usage: Usage): string {
	const n = (v: number | undefined) => (v && v > 0 ? `${Math.round(v / 100) / 10}k` : "0");
	const parts = [`${n(usage.input)} in`, `${n(usage.output)} out`];
	if (usage.cacheRead) parts.push(`${n(usage.cacheRead)} cached`);
	return parts.join(" / ");
}

function fmtDuration(ms: number): string {
	const s = Math.round(ms / 1000);
	return s < 60 ? `${s}s` : `${Math.floor(s / 60)}m${String(s % 60).padStart(2, "0")}s`;
}

/**
 * Turn a profile's `provider/id` into a model the runtime can select. The provider id is split at
 * the first `/`, because both provider ids and model ids may contain slashes. An unresolvable name
 * falls back to the parent's model — validation already warned at session start, and refusing here
 * would make one stale name break every spawn.
 */
function resolveModel(
	runtime: ModelRuntime,
	ref: string | undefined,
	ctx: ExtensionContext,
): ReturnType<ModelRuntime["getModel"]> {
	if (!ref || ref === "inherit") return ctx.model ?? undefined;

	const slash = ref.indexOf("/");
	if (slash !== -1) {
		const found = runtime.getModel(ref.slice(0, slash), ref.slice(slash + 1));
		if (found) return found;
	}
	return ctx.model ?? undefined;
}

function failure(reason: string) {
	return { isError: true, content: [{ type: "text" as const, text: reason }], details: {} };
}

export type { SpawnProfile };
