/**
 * Billing wiring. message_end is the only meter: price the request, persist it
 * through the store, mirror the record into render state. Sums scan the session
 * history (which excludes the message still landing), and billing runs in every
 * mode — the mirror only in tui.
 */

import type {
	ExtensionAPI,
	ExtensionContext,
	MessageEndEvent,
} from "@earendil-works/pi-coding-agent";
import { priceRequest } from "../billing.ts";
import { readBill } from "../store.ts";
import { applyRecord } from "../ui/data.ts";
import { refreshContext } from "../helpers/context.ts";
import { state } from "../state.ts";
import type { BillRecord, ModelRef, Usage } from "../types.ts";

/** The ModelRef billing prices with, straight from the session's active model. */
export function modelRef(ctx: ExtensionContext): ModelRef | undefined {
	return ctx.model
		? {
			id: ctx.model.id,
			provider: ctx.model.provider,
			cost: {
				input: ctx.model.cost.input,
				output: ctx.model.cost.output,
				cacheRead: ctx.model.cost.cacheRead,
				cacheWrite: ctx.model.cost.cacheWrite,
			},
		}
		: undefined;
}

/** The refine rewrite landed after the first mirror — refresh the dashboard. */
export function onRefined(record: BillRecord): void {
	applyRecord(record);
	state.tui?.requestRender();
}

export function zMessageEnd(pi: ExtensionAPI, event: MessageEndEvent, ctx: ExtensionContext): void {
	const usage = "usage" in event.message ? (event.message as { usage?: Usage }).usage : undefined;
	// bill iff usage: an empty message_end must not write a zero record
	let record = readBill();
	if (usage) record = priceRequest(pi, ctx, usage, modelRef(ctx), onRefined);
	if (record) applyRecord(record);
	if (ctx.mode !== "tui") return;
	refreshContext(ctx, pi);
	state.tui?.requestRender();
}
