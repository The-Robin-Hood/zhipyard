/**
 * Child spend: fold a finished `spawn` child's cost into zeus's own accounting.
 *
 * A spawned child runs in its own session, so `sumHistory` never sees its usage and the header's
 * total ignores it. A child's cost therefore enters here — from the tool result `spawn` returns —
 * and is persisted in its own section so a resume still knows what children cost.
 *
 * `tool_result` fires for every tool, so this filters: no `durationMs` (a streaming partial), no
 * `kind`/`model`, or not from `spawn`, and it is not a child's cost. Accruing a partial twice is the
 * bug this shape prevents, which is why `spendFromResult` demands a settled result.
 */
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { accrueSpend, CHILD_SECTION, readSpend, spendFromResult } from "../childSpend.ts";
import { writeSection } from "../store.ts";
import { state } from "../state.ts";

type ToolResultEvent = {
	toolName?: string;
	toolCallId?: string;
	isError?: boolean;
	details?: unknown;
};

/** Tool results already accrued, so a redelivered event cannot double-count. */
const accrued = new Set<string>();

/** session_start: tool call ids are per-session, so the dedupe set must start empty. */
export function resetChildSpend(): void {
	accrued.clear();
}

export function zChildSpend(pi: ExtensionAPI): void {
	pi.on("tool_result", (_event, ctx) => {
		const e = _event as ToolResultEvent;
		if (e.toolName !== "spawn") return;
		// An errored child still spent tokens — a timeout has spent a lot. Meter it if it reported
		// usage; a plain failure() has none, so it stays out of the total.
		if (e.toolCallId) {
			if (accrued.has(e.toolCallId)) return;
			accrued.add(e.toolCallId);
		}

		const spend = spendFromResult(e.details);
		if (!spend) {
			// A partial result reached us first; let a later settled one through.
			accrued.delete(e.toolCallId ?? "");
			return;
		}

		const next = accrueSpend(readSpend(), spend);
		writeSection(pi, CHILD_SECTION, next);

		// Tell pi about the child's spend too. A child runs in its own session, so its usage is in no
		// entry of ours; without this the footer's total stops short of what the provider billed. The
		// section above still carries it so the header can show the +N badge and explain the jump.
		//
		// `appendUsage` is pi 1.8.0. The dev install pins 1.3.0, whose types do not declare it, so the
		// call needs a widening cast: the runtime has it, the stale .d.ts does not. Drop the cast once
		// `node_modules` matches the bundled pi.
		const appendUsage = (pi as unknown as { appendUsage?: (r: unknown) => void }).appendUsage;
		appendUsage?.call(pi, {
			kind: "subagent",
			provider: spend.provider,
			model: spend.modelId,
			usage: {
				input: spend.input,
				output: spend.output,
				cacheRead: spend.cacheRead,
				cacheWrite: spend.cacheWrite,
				totalTokens: spend.input + spend.output + spend.cacheRead + spend.cacheWrite,
				// The child reports one total, not a split; put it in `total` only. pi sums
				// `cost.total`, and inventing a split would claim a precision spawn does not have.
				cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: spend.cost },
			},
			note: spend.kind,
		});

		// The header reads this; the bill's own totals are untouched by design.
		state.childSpend = { cost: next.totalCost, count: next.count };
		state.tui?.requestRender();
	});
}
