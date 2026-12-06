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
	pi.on("tool_result", (_event, _ctx) => {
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

		// The header reads this; the bill's own totals are untouched by design.
		state.childSpend = { cost: next.totalCost, count: next.count };
		state.tui?.requestRender();
	});
}
