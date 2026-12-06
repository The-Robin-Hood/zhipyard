/**
 * Child spend and the spawn renderer: the two claims that are easy to break silently.
 *
 *   1. A child's cost is accrued once and adds up — a redelivered or partial result must not
 *      double-count, or the header inflates every time a child streams.
 *   2. The footer survives a long answer. pi's fallback renderer clips a collapsed result to its
 *      first 10 lines, which is what made the cost look missing; zeus's renderer draws the footer
 *      itself and must still do so when the answer is 100 lines.
 *
 * Plain assertions, no framework. Exits non-zero on the first failure.
 */
import { accrueSpend, emptySpend, spendFromResult } from "../childSpend.ts";
import { spawnRenderer } from "../ui/spawn.ts";
import { resetChildSpend, zChildSpend } from "../handlers/childSpend.ts";

let failures = 0;
function check(name: string, fn: () => void): void {
	try {
		fn();
		console.log(`ok   ${name}`);
	} catch (err) {
		failures++;
		console.log(`FAIL ${name}\n     ${(err as Error).message}`);
	}
}

function assert(cond: unknown, message: string): void {
	if (!cond) throw new Error(message);
}

/** A tool result's details, as spawn returns them once a child has settled. */
function settled(cost: number) {
	return {
		kind: "review",
		model: "openrouter/anthropic/claude-haiku",
		thinking: "high",
		mode: "planning",
		usage: { input: 1200, output: 300, cacheRead: 0, cacheWrite: 0 },
		cost,
		blocked: 0,
		durationMs: 4200,
	};
}

check("a settled result parses into a spend", () => {
	const spend = spendFromResult(settled(0.0042));
	assert(spend, "spendFromResult returned undefined for a settled result");
	assert(spend.cost === 0.0042, `cost was ${spend.cost}`);
	assert(spend.input === 1200, `input was ${spend.input}`);
	assert(spend.kind === "review", `kind was ${spend.kind}`);
});

// Guard: a partial result carries no durationMs. Accruing it would count a child once per tick.
check("a partial result is not a spend", () => {
	const partial = { ...settled(0.0042), durationMs: undefined };
	assert(spendFromResult(partial) === undefined, "a partial result parsed as a spend — the header would inflate");
});

check("a non-spawn result is not a spend", () => {
	assert(spendFromResult({ path: "/tmp/x" }) === undefined, "an unrelated details object parsed as a spend");
	assert(spendFromResult(undefined) === undefined, "undefined parsed as a spend");
	assert(spendFromResult("nope") === undefined, "a string parsed as a spend");
});

check("spend accrues and accumulates across children", () => {
	const spend = spendFromResult(settled(0.0042));
	assert(spend, "fixture did not parse");
	const next = accrueSpend(emptySpend(), spend);
	assert(next.count === 1, `count was ${next.count}`);
	assert(Math.abs(next.totalCost - 0.0042) < 1e-9, `totalCost was ${next.totalCost}`);

	const spend2 = spendFromResult({ ...settled(0.001), kind: "scout" });
	assert(spend2, "second fixture did not parse");
	const next2 = accrueSpend(next, spend2);
	assert(next2.count === 2, `count was ${next2.count}`);
	assert(Math.abs(next2.totalCost - 0.0052) < 1e-9, `totalCost was ${next2.totalCost}`);
	assert(next2.recent[0].kind === "scout", "recent is not newest-first");
});

check("accruing from nothing starts at zero, not NaN", () => {
	const spend = spendFromResult(settled(0.002));
	assert(spend, "fixture did not parse");
	const next = accrueSpend(undefined, spend);
	assert(Number.isFinite(next.totalCost), "totalCost was not finite starting from undefined");
	assert(next.count === 1, `count was ${next.count}`);
});

// ---- the renderer: the bug this was written for ----

/** A theme whose colour helpers are identity, so assertions read plain text. */
const theme = { fg: (_: string, text: string) => text } as never;

function render(content: { type: "text"; text: string }[], details: unknown): string {
	const renderer = spawnRenderer("spawn", () => undefined);
	assert(renderer?.renderResult, "the resolver claimed spawn but supplied no renderResult");
	const container = renderer.renderResult({ content, details } as never, {} as never, theme) as unknown as {
		render(width: number): string[];
	};
	return container.render(120).join("\n");
}

check("the footer is drawn even when the answer is longer than 10 lines", () => {
	const answer = Array.from({ length: 100 }, (_, i) => `line ${i}`).join("\n");
	// spawn's REAL footer: an em-dash-prefixed identity line, then the token counts with the cost
	// hung off the same line. A hand-written approximation hid two bugs, so use the true shape.
	const footer = "— spawn review · openrouter/anthropic/claude-haiku · 4s\n1.2k in / 300 out · $0.0042";

	// Exactly what spawn returns: the footer is appended to the text for print mode.
	const out = render([{ type: "text", text: `${answer}\n\n${footer}` }], settled(0.0042));

	// pi clips a collapsed fallback result to its first 10 lines. The footer used to live on
	// line 102, so it was invisible. Our renderer must put it in the output unconditionally.
	assert(out.includes("$0.0042"), "the cost was missing from a 100-line answer — this is the original bug");
	assert(out.includes("line 99"), "the tail of the answer was lost");
	// pi clips a collapsed result to its FIRST 10 lines. Drawing the footer last — the obvious
	// choice — put it on line 102 and cut it off, which is the bug this renderer exists to fix.
	const clipped = out.split("\n").slice(0, 10).join("\n");
	assert(clipped.includes("$0.0042"), "the footer was outside the first 10 lines — pi would clip it");
	assert(out.includes("spawn review"), "the footer's identity line was missing");
	// And it must appear once, not twice: the copy inside `content` is stripped.
	const occurrences = out.split("$0.0042").length - 1;
	assert(occurrences === 1, `the footer was drawn ${occurrences} times, expected once`);
});

// spawn writes a short label; details.model is the resolved `provider/id`. They can differ, and the
// strip must not depend on them agreeing or the footer is drawn twice.
check("a footer whose label differs from details still strips", () => {
	const answer = "the answer";
	const asWritten = "— spawn review · claude-haiku · 4s\n1.2k in / 300 out · $0.0042";
	const out = render([{ type: "text", text: `${answer}\n\n${asWritten}` }], settled(0.0042));
	const occurrences = out.split("$0.0042").length - 1;
	assert(occurrences === 1, `the footer was drawn ${occurrences} times when the label differed`);
	assert(out.includes("the answer"), "the answer was dropped");
});

check("the answer itself is still shown", () => {
	const out = render([{ type: "text", text: "line 0\n\n" }], undefined);
	assert(out.includes("line 0"), "the answer text was dropped");
});

check("a partial result shows the answer and no footer", () => {
	const out = render([{ type: "text", text: "working…" }], { kind: "review", model: "x" });
	assert(out.includes("working…"), "a streaming child showed no status");
	assert(!out.includes("$"), "a partial result drew a cost it does not have yet");
});

check("a tool that is not spawn is left alone", () => {
	const sentinel = { renderResult: () => undefined } as never;
	const resolved = spawnRenderer("bash", () => sentinel);
	assert(resolved === sentinel, "zeus overrode a tool it does not own");
});

// A tool call id is per-session. The dedupe set is process memory, so without a reset an id
// reused after /new would be swallowed and the child's cost lost.
check("a tool call id reused after /new still accrues", () => {
	const appended: unknown[] = [];
	type Handler = (event: unknown, ctx: unknown) => void;
	let handler: Handler | undefined;
	const pi = {
		appendEntry: (_key: string, data: unknown) => appended.push(data),
		on: (_name: string, h: Handler) => {
			handler = h;
		},
	} as never;
	zChildSpend(pi);

	assert(handler, "zChildSpend registered no tool_result handler");

	const event = { toolName: "spawn", toolCallId: "call-1", details: settled(0.0042) };
	handler!(event, {});
	const afterFirst = appended.length;
	handler!(event, {});
	assert(appended.length === afterFirst, "a redelivered result double-counted");

	// a new session: same id, and it must count again
	resetChildSpend();
	handler!(event, {});
	assert(appended.length === afterFirst + 1, "an id reused after /new was swallowed — the cost was lost");
});


// A child that timed out still spent tokens the provider bills, and spawn now reports them on an
// errored result. The handler must meter that rather than skip every isError — a timeout is the
// expensive case, so skipping it silently under-reported the header.
check("an errored child that reported usage is still metered", () => {
	let handler: ((event: unknown, ctx: unknown) => void) | undefined;
	const appended: unknown[] = [];
	const pi = {
		on: (name: string, fn: (e: unknown, c: unknown) => void) => {
			if (name === "tool_result") handler = fn;
		},
		appendEntry: (_k: string, data: unknown) => appended.push(data),
	};
	resetChildSpend();
	zChildSpend(pi as never);
	assert(handler, "zChildSpend did not subscribe to tool_result");

	handler!(
		{
			toolName: "spawn",
			isError: true,
			toolCallId: "call-timeout",
			details: settled(0.0091),
			content: [{ type: "text", text: "child exceeded 900s" }],
		},
		{},
	);
	assert(appended.length === 1, "a timed-out child's spend was dropped because the result was an error");
});

// A child's spend must reach pi's own totals, not only zeus's section. The child runs in its own
// session, so none of its usage is in an entry pi scans; without appendUsage the footer's total
// stops short of what the provider billed, and the header's total disagreed with pi's.
check("a child's spend is reported to pi with appendUsage", () => {
	let handler: ((event: unknown, ctx: unknown) => void) | undefined;
	const usage: unknown[] = [];
	const pi = {
		on: (name: string, fn: (e: unknown, c: unknown) => void) => {
			if (name === "tool_result") handler = fn;
		},
		appendEntry: () => {},
		appendUsage: (r: unknown) => usage.push(r),
	};
	resetChildSpend();
	zChildSpend(pi as never);
	assert(handler, "zChildSpend did not subscribe to tool_result");

	handler!(
		{ toolName: "spawn", toolCallId: "call-usage", details: settled(0.0091), content: [] },
		{},
	);
	assert(usage.length === 1, "the child's spend never reached pi's totals");
	const rec = usage[0] as { provider: string; model: string; usage: { cost: { total: number } } };
	assert(rec.provider === "openrouter", `the record must name the child's provider, got ${rec.provider}`);
	assert(rec.usage.cost.total === 0.0091, "the child's cost must ride the usage entry");
});

if (failures > 0) {
	console.log(`\n${failures} failing`);
	process.exit(1);
}
console.log("\nall checks passed");
