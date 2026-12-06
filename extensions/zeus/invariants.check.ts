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
import { BILL_SECTION, RECORD_KEY, UI_SECTION } from "./store.ts";
import { CHILD_SECTION } from "./childSpend.ts";
import { captureHost, priceUsage, resetBillingSession } from "./billing.ts";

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
		cost: { input: 1, output: 2, cacheRead: 0.5 },
	} as const;
	const usage = { input: 1_000_000, output: 0, cacheRead: 0, cacheWrite: 0 };

	// a captured upstream must not change a price it has no rates for
	captureHost({ provider: "openrouter", data: { provider: "SomeUpstream" } });
	assert.equal(priceUsage(usage, model), 1, "an unresolved upstream falls back to catalog rates");

	resetBillingSession();
	assert.equal(priceUsage(usage, model), 1, "reset leaves catalog pricing intact");
	console.log("5 · billing reset is safe to run at session start ok");
}

console.log("ALL INVARIANT CHECKS PASSED");
