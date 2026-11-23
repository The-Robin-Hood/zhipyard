/**
 * billing — the factory's calculator. Owns all pricing and math: which provider
 * serves a request, what it costs per M, and the running session totals
 *
 * Unknown upstream rates fall back to the model's catalog rates and are refined
 * once the endpoint fetch lands — one fetch per model@host per process. Totals
 * come from a full history scan at bill time; the snapshot is taken once per
 * bill and reused by the refine rewrite, so a session entry landing in between
 * cannot double-count.
 */

import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import { BILL_SECTION, writeSection } from "./store.ts";
import type { BillRecord, ModelRef, Usage } from "./types.ts";

const OPENROUTER_ENDPOINTS = "https://openrouter.ai/api/v1/models";

interface Rates {
	input: number;
	output: number;
	cache: number;
	label: string;
}

interface Endpoint {
	provider_name: string;
	pricing?: { prompt?: string; completion?: string; input_cache_read?: string };
}

/** Billed usage already on the session, summed like pi's footer. */
interface Totals {
	input: number;
	output: number;
	cacheRead: number;
	cacheWrite: number;
}

/** Routed upstream that served the latest OpenRouter request, when known. */
let host: string | undefined;
/** Resolved upstream rates per model+host (one fetch fills one slot; kept for the process). */
const rateCache = new Map<string, Rates>();
/** In-flight endpoint fetches, so the first bill per model dedupes. */
const fetching = new Map<string, Promise<void>>();

/** session_start: a new session must not inherit the old session's routing. */
export function resetBillingSession(): void {
	host = undefined;
}

/** The routed upstream rides every OpenRouter stream chunk; capture it. */
export function captureHost(event: { provider?: string; data?: unknown }): void {
	if (event.provider !== "openrouter") return;
	const name = (event.data as { provider?: string } | undefined)?.provider;
	if (name) host = name;
}

/**
 * Price one request at the given usage, persist it, and return the record.
 * When upstream rates are unresolved, a one-per-model fetch refines the record
 * in place; `onRefined` fires with the rewritten record if that lands.
 * `usage: undefined` (compaction) still bills: totals absorb the call's cost.
 */
export function priceRequest(
	pi: ExtensionAPI,
	ctx: ExtensionContext,
	usage: Usage | undefined,
	model: ModelRef | undefined,
	onRefined?: (record: BillRecord) => void,
): BillRecord {
	// Snapshot the history once; the refine rewrite reuses it.
	const totals = sumHistory(ctx);
	const record = buildRecord(usage, model, totals);
	writeSection(pi, BILL_SECTION, record);

	const cacheKey = model?.provider === "openrouter" && host ? `${model.id}@${host}` : undefined;
	if (cacheKey && !rateCache.has(cacheKey) && !fetching.has(cacheKey)) {
		const key = cacheKey;
		const [id] = key.split("@");
		const task = fetchEndpoints(id)
			.then((endpoints) => {
				const rates = ratesForHost(endpoints, host);
				if (rates) {
					rateCache.set(key, rates);
					// Rewrite at the true rates, reusing the snapshot — never rescan
					// history here: entries landed in the meantime.
					const refined = buildRecord(usage, model, totals);
					writeSection(pi, BILL_SECTION, refined);
					onRefined?.(refined);
				}
			})
			.catch(() => {
				// Offline or slow: the catalog-rate record already persisted.
			})
			.finally(() => {
				fetching.delete(key);
			});
		fetching.set(key, task);
	}
	return record;
}

/** One billed request plus the running session totals. */
function buildRecord(usage: Usage | undefined, model: ModelRef | undefined, totals: Totals): BillRecord {
	const input = usage?.input ?? 0;
	const output = usage?.output ?? 0;
	const cacheRead = usage?.cacheRead ?? 0;
	const cacheWrite = usage?.cacheWrite ?? 0;
	const rates = resolveRates(model);
	return {
		provider: {
			name: rates.label,
			inputCostPerM: rates.input,
			outputCostPerM: rates.output,
			cacheCostPerM: rates.cache,
		},
		inputToken: input,
		outputToken: output,
		cacheReadToken: cacheRead,
		cacheWriteToken: cacheWrite,
		cost: apply(input, output, cacheRead, rates),
		totalInputToken: totals.input + input,
		totalOutputToken: totals.output + output,
		totalCacheReadToken: totals.cacheRead + cacheRead,
		totalCacheWriteToken: totals.cacheWrite + cacheWrite,
		totalCost: apply(totals.input + input, totals.output + output, totals.cacheRead + cacheRead, rates),
	};
}

/** Cached upstream rates when known, else the model's catalog rates. */
function resolveRates(model: ModelRef | undefined): Rates {
	if (model?.provider === "openrouter" && host) {
		const cached = rateCache.get(`${model.id}@${host}`);
		if (cached) return cached;
	}
	return {
		input: model?.cost.input ?? 0,
		output: model?.cost.output ?? 0,
		cache: model?.cost.cacheRead ?? 0,
		label: host ?? model?.provider ?? "unknown",
	};
}

/** Session cost at the given per-M rates; cache writes are excluded. */
function apply(input: number, output: number, cacheRead: number, rates: Rates): number {
	return (input * rates.input + output * rates.output + cacheRead * rates.cache) / 1e6;
}

/**
 * Price usage that never reached this session's own entries — a spawned child's tokens.
 *
 * Exported so the only multiply-by-rate in the package stays in this file: `spawn` sums a child's
 * usage from the child's session and asks here what it cost. Without a model the cost is zero, and
 * the caller can say "cost unknown" rather than printing a fabricated number.
 */
export function priceUsage(usage: Usage, model: ModelRef | undefined): number {
	return apply(usage.input ?? 0, usage.output ?? 0, usage.cacheRead ?? 0, resolveRates(model));
}

/** Sum billed usage over every session entry (requests, compaction, summaries). */
function sumHistory(ctx: ExtensionContext): Totals {
	const totals: Totals = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 };
	const add = (usage: Usage | undefined) => {
		if (!usage) return;
		totals.input += usage.input ?? 0;
		totals.output += usage.output ?? 0;
		totals.cacheRead += usage.cacheRead ?? 0;
		totals.cacheWrite += usage.cacheWrite ?? 0;
	};
	for (const entry of ctx.sessionManager.getEntries()) {
		if (entry.type === "usage") add(entry.usage);
		else if ((entry.type === "branch_summary" || entry.type === "compaction") && entry.usage) add(entry.usage);
		else if (entry.type === "message") {
			if (entry.message.role === "toolResult") add(entry.message.usage);
			else if (entry.message.role === "assistant") add((entry.message as { usage?: Usage }).usage);
		}
	}
	return totals;
}

/** Endpoint lists per OpenRouter model id; one fetch per model per process. */
const endpointsCache = new Map<string, Promise<Endpoint[]>>();

function fetchEndpoints(modelId: string): Promise<Endpoint[]> {
	let task = endpointsCache.get(modelId);
	if (!task) {
		task = fetch(`${OPENROUTER_ENDPOINTS}/${modelId}/endpoints`, {
			signal: AbortSignal.timeout(8000),
			headers: { Accept: "application/json" },
		})
			.then((res) =>
				res.ok
					? (res.json() as Promise<{ data?: { endpoints?: Endpoint[] } }>)
					: Promise.reject(new Error(`OpenRouter ${res.status}`)),
			)
			.then((body) => body.data?.endpoints ?? []);
		endpointsCache.set(modelId, task);
		// A failed fetch frees the slot so the next bill retries.
		task.catch(() => endpointsCache.delete(modelId));
	}
	return task;
}

/** Rates of the endpoint served by `host`, when listed. */
function ratesForHost(endpoints: Endpoint[], host: string | undefined): Rates | undefined {
	const endpoint = endpoints.find((e) => e.provider_name === host);
	const prompt = Number(endpoint?.pricing?.prompt);
	const completion = Number(endpoint?.pricing?.completion);
	const cacheRead = Number(endpoint?.pricing?.input_cache_read);
	if (!host || !Number.isFinite(prompt) || !Number.isFinite(completion) || !Number.isFinite(cacheRead)) return undefined;
	return { input: prompt * 1e6, output: completion * 1e6, cache: cacheRead * 1e6, label: host };
}
