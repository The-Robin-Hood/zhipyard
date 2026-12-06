/**
 * Display data for the bar. Zeus computes nothing here: usage, pricing and cost
 * live in billing, persisted by the store; this module copies the persisted
 * record into render state.
 */
import type { BillRecord } from "../types.ts";
import { state } from "../state.ts";

/** Drop the mirrored record — a fresh or resumed-without-record session shows zeros. */
export function clearMirror(): void {
	state.last = undefined;
	state.provider = undefined;
	state.pricing = undefined;
	state.stats = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, cost: 0 };
	state.childSpend = undefined;
}

/** Copy the persisted record into the bar's render state. No math. */
export function applyRecord(record: BillRecord): void {
	state.last = record;
	state.provider = record.provider.name;
	state.pricing = {
		input: record.provider.inputCostPerM,
		output: record.provider.outputCostPerM,
		cache: record.provider.cacheCostPerM,
		label: record.provider.name,
	};
	state.stats = {
		input: record.totalInputToken,
		output: record.totalOutputToken,
		cacheRead: record.totalCacheReadToken,
		cacheWrite: record.totalCacheWriteToken,
		cost: record.totalCost,
	};
}

/** Last request and cumulative totals, as computed by billing. */
export function formatZeusData(d: BillRecord): string {
	const n = (v: number) => v.toLocaleString("en-US");
	return [
		`Provider: ${d.provider.name}`,
		`Last request: in ${n(d.inputToken)}, out ${n(d.outputToken)}, cache read ${n(d.cacheReadToken)}, cache write ${n(d.cacheWriteToken)} — $${d.cost.toFixed(4)}`,
		`Session: in ${n(d.totalInputToken)}, out ${n(d.totalOutputToken)}, cache read ${n(d.totalCacheReadToken)}, cache write ${n(d.totalCacheWriteToken)} — $${d.totalCost.toFixed(4)}`,
	].join("\n");
}


