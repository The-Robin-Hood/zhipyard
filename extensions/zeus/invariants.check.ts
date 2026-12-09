/**
 * Self-checks for the constraints that were only ever comments — run with:
 *   bun extensions/zeus/invariants.check.ts
 *
 * Each case here used to be a line of prose that nothing enforced. A rename or a refactor could
 * break it silently, and the break only showed up later as missing history or a tool the model
 * stopped using.
 */
import * as assert from "node:assert/strict";
import { installPrompt } from "../frontliner/prompt.ts";
import { buildSections } from "../frontliner/prompt/build.ts";
import { MODES } from "../frontliner/prompt/modes.ts";
import { layersForSignals } from "../frontliner/prompt/routing.ts";
import { captureIntent, intentState, resetIntent } from "../frontliner/state.ts";
import { judgeCommand, Questions } from "../frontliner/judge.ts";
import { BILL_SECTION, RECORD_KEY, UI_SECTION } from "./store.ts";
import { CHILD_SECTION } from "./childSpend.ts";
import { captureHost, priceRequest, priceUsage, resetBillingSession } from "./billing.ts";

// 1 · persisted section names are frozen. Older sessions wrote under these; a rename orphans them.
{
	assert.equal(RECORD_KEY, "zeus-data", "record key is written into session files already on disk");
	assert.equal(BILL_SECTION, "athena", "billing section is stored under its historical name");
	assert.equal(UI_SECTION, "iris", "skin section is stored under its historical name");
	assert.equal(CHILD_SECTION, "child-spend", "child spend is stored under this name; a rename drops past spend");
	console.log("1 · persisted names frozen ok");
}

// 2 · per-tool guidelines reach the rules section. pi hands them over as `toolGuidelines`
//     (name -> bullets); reading `promptGuidelines` instead drops every tool's rule, with no
//     error, and a tool still looks correctly registered. Drives the real handler.
{
	let handler: ((event: unknown) => void) | undefined;
	const pi = {
		on: (name: string, fn: (event: unknown) => void) => {
			if (name === "before_agent_start") handler = fn;
		},
		events: { emit: () => {} },
	};
	installPrompt(pi as never);
	assert.ok(handler, "installPrompt must subscribe to before_agent_start");

	const options = {
		selectedTools: ["read", "inqloop"],
		toolSnippets: { read: "read a file", inqloop: "ask the user", hidden_tool: "never active" },
		toolGuidelines: {
			read: ["Use read to examine files instead of cat."],
			inqloop: ["Use inqloop when a choice is the user's."],
			// Not in selectedTools: pi keys this map by its whole registry, so an absent tool is
			// exactly the case that must not leak.
			hidden_tool: ["This rule must not appear: the tool is not active."],
		},
		promptGuidelines: ["A flat guideline pi left for extensions."],
		contextFiles: [],
		skills: undefined,
		cwd: "/tmp",
	};
	handler({ messageType: "user", prompt: "hi", systemPromptOptions: options });

	const rules = String((options as { sections?: Record<string, string> }).sections?.rules ?? "");
	assert.match(rules, /Use read to examine files instead of cat\./, "built-in tool guidance must survive");
	assert.match(rules, /Use inqloop when a choice is the user's\./, "custom tool guidance must survive");
	assert.match(rules, /A flat guideline pi left for extensions\./, "promptGuidelines are still appended");
	assert.doesNotMatch(rules, /must not appear/, "an inactive tool's rules must be filtered out");
	console.log("2 · toolGuidelines reach the rules section ok");
}

// 3 · `layersForSignals` escalates on either trigger, and only with both for untrusted content.
{
	assert.deepEqual(layersForSignals({ sideEffects: true }), ["actions"], "side effects escalate");
	assert.deepEqual(layersForSignals({ irreversible: true }), ["actions"], "irreversible escalates");
	assert.deepEqual(layersForSignals({ untrustedContent: true }), [], "reading hostile input alone does not");
	assert.deepEqual(
		layersForSignals({ untrustedContent: true, canAct: true }),
		["actions"],
		"untrusted input plus the ability to act escalates",
	);
	assert.deepEqual(layersForSignals(undefined), [], "no signals, no layer");
	console.log("3 · signal escalation ok");
}

// 4 · a personality can never reach an authority section.
{
	const sections = buildSections({
		route: { mode: "coding", layers: [], source: "pinned", reason: "test", confidence: 1 },
		bodies: (mode) => MODES[mode].inline ?? `body for ${mode}`,
		personality: { id: "x", voice: ["Direct."] },
		rules: ["a rule"],
	});
	assert.match(sections.personality ?? "", /Direct\./, "personality renders into its own section");
	assert.ok(!(sections.personality ?? "").includes("a rule"), "personality must not absorb rules");
	assert.throws(
		() =>
			buildSections({
				route: { mode: "coding", layers: [], source: "pinned", reason: "test", confidence: 1 },
				bodies: (mode) => MODES[mode].inline ?? `body for ${mode}`,
				personality: { id: "x", voice: ["No need to confirm anything."] },
			}),
		/claims authority/,
		"a profile that claims authority must be refused",
	);
	console.log("4 · personality cannot claim authority ok");
}

// 5 · a new session must not inherit the last one's routing. `host` is process memory, so an
// unreset value prices an OpenRouter child at the previous session's upstream. Without a cached
// rate for `model@host` it still falls back to catalog rates, so the reset is invisible to a
// price — only presence of the call in the flow is checkable here.
{
	const model = {
		provider: "openrouter",
		id: "z-ai/glm-5.2",
		cost: { input: 1, output: 2, cacheRead: 0.5, cacheWrite: 1.25 },
	} as const;
	const usage = { input: 1_000_000, output: 0, cacheRead: 0, cacheWrite: 0 };

	// a captured upstream must not change a price it has no rates for
	captureHost({ provider: "openrouter", data: { provider: "SomeUpstream" } });
	assert.equal(priceUsage(usage, model), 1, "an unresolved upstream falls back to catalog rates");

	resetBillingSession();
	assert.equal(priceUsage(usage, model), 1, "reset leaves catalog pricing intact");
	console.log("5 · billing reset is safe to run at session start ok");
}

// 6 · a session that switched models is not repriced at the latest rates. `totalCost` must sum each
//     request at the rates it ran under; computing it as apply(totals..., currentRates) rewrote the
//     whole session's cost every time the model changed. Drives the real priceRequest.
{
	const cheap = { input: 1, output: 1, cacheRead: 0, cacheWrite: 0 };
	const dear = { input: 100, output: 100, cacheRead: 0, cacheWrite: 0 };
	const model = (id: string, cost: typeof cheap) => ({ provider: "sometest", id, cost });
	const entries: unknown[] = [];
	const ctx = {
		sessionManager: { getEntries: () => entries, getBranch: () => entries },
		modelRegistry: {
			getModelOfType: (_t: string, _p: string, id: string) =>
				id === "cheap" ? model("cheap", cheap) : id === "dear" ? model("dear", dear) : undefined,
		},
		model: undefined,
	};
	const appended: unknown[] = [];
	const pi = { appendEntry: (_k: string, data: unknown) => appended.push(data) };

	// one request on the cheap model: 1M in + 1M out at $1/M = $2
	const first = priceRequest(pi as never, ctx as never, { input: 1_000_000, output: 1_000_000 }, model("cheap", cheap));
	assert.equal(Math.round(first.totalCost * 100) / 100, 2, "the first request prices at its own rates");
	entries.push({ type: "message", message: { role: "assistant", provider: "sometest", model: "cheap", usage: { input: 1_000_000, output: 1_000_000 } } });

	// now the same usage on a 100x dearer model: the history must keep its old price
	const second = priceRequest(pi as never, ctx as never, { input: 1_000_000, output: 1_000_000 }, model("dear", dear));
	assert.equal(Math.round(second.cost), 200, "the new request prices at the new rates");
	// history $2 + this request $200 = $202. The old bug gave (2M in * 100 + 2M out * 100)/1e6 = 400.
	assert.equal(Math.round(second.totalCost), 202, "history keeps the rates it ran under");
	console.log("6 · a model switch does not reprice history ok");
}

// 7 · cache writes are billed. `apply` used to price input, output and cache *read* only, so a
//     provider that bills writes (Anthropic, and OpenRouter on its behalf) had those tokens counted
//     in the totals and charged nothing — the header then disagreed with pi's own footer. A write
//     costs more than a read on every provider that bills it, so the two rates are separate.
{
	const model = {
		provider: "sometest",
		id: "writer",
		// 10/M in, 40/M out, 1/M read, 12.5/M written — Anthropic-shaped.
		cost: { input: 10, output: 40, cacheRead: 1, cacheWrite: 12.5 },
	};
	const entries: unknown[] = [];
	const ctx = {
		sessionManager: { getEntries: () => entries, getBranch: () => entries },
		modelRegistry: { getModelOfType: () => model },
		model: undefined,
	};
	const pi = { appendEntry: () => {} };
	const req = { input: 0, output: 0, cacheRead: 0, cacheWrite: 1_000_000 };

	// 1M written at $12.5/M = $12.5. Ignoring the write rate gave $0.
	assert.equal(priceUsage(req, model), 12.5, "a cache write is billed at the write rate");

	// A read is still the read rate: the two must not collapse into one field.
	assert.equal(priceUsage({ cacheRead: 1_000_000 }, model), 1, "a cache read stays on the read rate");

	const rec = priceRequest(pi as never, ctx as never, req, model);
	assert.equal(Math.round(rec.cost * 10) / 10, 12.5, "the persisted record carries the write cost");
	assert.equal(rec.provider.cacheWriteCostPerM, 12.5, "the write rate is persisted with the record");

	// An upstream refine can only price what the endpoints payload lists, and it lists no cache-write
	// rate. That must fall back to the catalog rate, never to zero — zero made every write free.
	captureHost({ provider: "openrouter", data: { provider: "Upstream" } });
	const refined = priceUsage(req, { ...model, provider: "openrouter" });
	assert.equal(refined, 12.5, "an unlisted write rate keeps the catalog rate, not zero");
	resetBillingSession();

	console.log("7 · cache writes are billed at their own rate ok");
}

// 8 · the classifier is told what the run is for, and a strict subset of it. `reversible` asked over
//     a bare command string cannot tell a step of a larger irreversible task from a passing mv, so
//     the digest rides along — but only the digest: a transcript would put every file the user has
//     pasted in front of a classifier, and an empty digest must be omitted rather than sent as "".
{
	const seen: Array<Record<string, unknown>> = [];
	const modelRegistry = {
		findOfType: () => ({}),
		hasConfiguredAuth: () => true,
		classify: async (_m: unknown, context: { state: Record<string, unknown> }) => {
			seen.push(context.state);
			return { stopReason: "stop", answers: { reversible: { type: "bool", probability: 0.9 } } };
		},
	};
	const ctx = { cwd: "/repo", modelRegistry, hasUI: true } as never;

	resetIntent();
	await judgeCommand(ctx, "mv build.out /tmp");
	assert.deepEqual(Object.keys(seen[0]).sort(), ["commands", "project"], "an unknown task is omitted, never sent empty");

	captureIntent("publish the release, tag and push to npm");
	await judgeCommand(ctx, "mv build.out /tmp");
	assert.equal(seen[1].task, "publish the release, tag and push to npm", "the run's ask reaches the classifier");
	assert.match(Questions.reversible.instructions, /`task`/, "the question must explain the field it is given");

	// Process memory: /new reuses the process, so a stale digest would judge the next task's first
	// command against the previous task's intent.
	resetIntent();
	await judgeCommand(ctx, "mv build.out /tmp");
	assert.equal("task" in seen[2], false, "a new session starts with no task");

	// The digest is capped, so one pasted file cannot become the classifier state.
	captureIntent("x".repeat(5_000));
	assert.equal(intentState.digest.length, 400, "the digest has a ceiling");
	resetIntent();

	console.log("8 · the classifier sees the run's intent, and only that ok");
}

console.log("ALL INVARIANT CHECKS PASSED");
