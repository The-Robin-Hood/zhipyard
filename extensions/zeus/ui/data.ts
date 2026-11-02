/**
 * Display data for the bar. Atlas computes nothing here: usage, pricing and
 * cost live in athena, persisted by hestia; atlas copies athena's `zeus-data`
 * section into its render state.
 */
import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { VERSION, getAgentDir, loadSkillsFromDir } from "@earendil-works/pi-coding-agent";
import type { BillRecord } from "../types.ts";
import { state } from "../state.ts";



/** Athena's section of the latest merged `zeus-data` record, or undefined. */
export function athenaRecord(pi: ExtensionAPI): BillRecord | undefined {
	let found: BillRecord | undefined;
	pi.events.emit("hestia:read", { daemon: "athena", cb: (data: unknown) => (found = data as BillRecord | undefined) });
	return found;
}

/** Copy athena's persisted record into the bar's render state. No math. */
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

/** Last request and cumulative totals, as computed by athena. */
export function formatAthenaData(d: BillRecord): string {
	const n = (v: number) => v.toLocaleString("en-US");
	return [
		`Provider: ${d.provider.name}`,
		`Last request: in ${n(d.inputToken)}, out ${n(d.outputToken)}, cache read ${n(d.cacheReadToken)}, cache write ${n(d.cacheWriteToken)} — $${d.cost.toFixed(4)}`,
		`Session: in ${n(d.totalInputToken)}, out ${n(d.totalOutputToken)}, cache read ${n(d.totalCacheReadToken)}, cache write ${n(d.totalCacheWriteToken)} — $${d.totalCost.toFixed(4)}`,
	].join("\n");
}


