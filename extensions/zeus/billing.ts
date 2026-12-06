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
import { BILL_SECTION, readBill, writeSection } from "./store.ts";
import { state } from "./state.ts";
import type { BillRecord, ModelRef, Usage } from "./types.ts";

const OPENROUTER_ENDPOINTS = "https://openrouter.ai/api/v1/models";

interface Rates {
	input: number;
	output: number;
	/** Cache *read* rate. Kept as `cache` so the persisted `cacheCostPerM` needs no rename. */
	cache: number;
	/** Cache *write* rate. A write costs more than a read on every provider that bills it. */
	cacheWrite: number;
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
	/** Cost of the history, each request at the rates that applied when it ran. */
	cost: number;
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

	// Capture the upstream now, not when the fetch lands: `host` moves with the next request, and
	// reading it late cached host B's rates under host A's key.
	const billedHost = host;
	const cacheKey = model?.provider === "openrouter" && billedHost ? `${model.id}@${billedHost}` : undefined;
	if (cacheKey && !rateCache.has(cacheKey) && !fetching.has(cacheKey)) {
		const key = cacheKey;
		// The generation this rewrite belongs to. A fetch that straddles /new must not write its
		// result into the next session.
		const generation = state.sessionGeneration;
		const task = fetchEndpoints(model?.id ?? "")
			.then((endpoints) => {
				// The catalog rates for this model supply anything the endpoint payload omits.
				const rates = ratesForHost(endpoints, billedHost, catalogRates(model as { cost: { input: number; output: number; cacheRead: number; cacheWrite: number } }));
				if (!rates) return;
				rateCache.set(key, rates);
				if (state.sessionGeneration !== generation) return;
				// Re-price *this* request at the true rates against the snapshot taken when it ran.
				// Do not reuse the snapshot for the totals: requests priced during the fetch have been
				// persisted since, and writing `totals` back would drop them. Rescanning would price the
				// in-flight request twice, so take the persisted record's totals and rewrite only the
				// cost of the request being refined.
				const current = readBill();
				if (!current) return;
				const refined: BillRecord = {
					...current,
					provider: {
						name: rates.label,
						inputCostPerM: rates.input,
						outputCostPerM: rates.output,
						cacheCostPerM: rates.cache,
					},
					cost: apply(usage?.input ?? 0, usage?.output ?? 0, usage?.cacheRead ?? 0, usage?.cacheWrite ?? 0, rates),
				};
				// Keep the running total consistent with the corrected request price.
				refined.totalCost = current.totalCost - current.cost + refined.cost;
				writeSection(pi, BILL_SECTION, refined);
				onRefined?.(refined);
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
			cacheWriteCostPerM: rates.cacheWrite,
		},
		inputToken: input,
		outputToken: output,
		cacheReadToken: cacheRead,
		cacheWriteToken: cacheWrite,
		cost: apply(input, output, cacheRead, cacheWrite, rates),
		totalInputToken: totals.input + input,
		totalOutputToken: totals.output + output,
		totalCacheReadToken: totals.cacheRead + cacheRead,
		totalCacheWriteToken: totals.cacheWrite + cacheWrite,
		// The history at the rates each request actually ran at, plus this one. Never
		// `apply(totals..., rates)` — that repriced every past request at the current model.
		totalCost: totals.cost + apply(input, output, cacheRead, cacheWrite, rates),
	};
}

/** The model's own published rates. Used for a past request, which keeps its own price. */
function catalogRates(model: { cost: { input: number; output: number; cacheRead: number; cacheWrite: number } }): Rates {
	return {
		input: model.cost.input,
		output: model.cost.output,
		cache: model.cost.cacheRead,
		cacheWrite: model.cost.cacheWrite,
		label: "catalog",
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
		cacheWrite: model?.cost.cacheWrite ?? 0,
		label: host ?? model?.provider ?? "unknown",
	};
}

/**
 * Cost of one request at the given per-M rates. Cache writes are billed as their own rate, not
 * folded into reads: every provider that bills them charges more for a write than for a read.
 */
function apply(input: number, output: number, cacheRead: number, cacheWrite: number, rates: Rates): number {
	return (input * rates.input + output * rates.output + cacheRead * rates.cache + cacheWrite * rates.cacheWrite) / 1e6;
}

/**
 * Price usage that never reached this session's own entries — a spawned child's tokens.
 *
 * Exported so the only multiply-by-rate in the package stays in this file: `spawn` sums a child's
 * usage from the child's session and asks here what it cost. Without a model the cost is zero, and
 * the caller can say "cost unknown" rather than printing a fabricated number.
 */
export function priceUsage(usage: Usage, model: ModelRef | undefined): number {
	return apply(usage.input ?? 0, usage.output ?? 0, usage.cacheRead ?? 0, usage.cacheWrite ?? 0, resolveRates(model));
}

/** Sum billed usage over every session entry (requests, compaction, summaries). */
/**
 * Walk the history once. Tokens are summed, and every request is priced at *its own* rates —
 * `provider` and `model` ride each assistant message, so a session that switched models does not
 * get its old requests repriced at the new model's rate. Repricing the lot at the latest rates was
 * the bug: the bar's total rewrote history every time the model changed.
 */
function sumHistory(ctx: ExtensionContext): Totals {
	const totals: Totals = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, cost: 0 };
	const add = (usage: Usage | undefined, rates: Rates) => {
		if (!usage) return;
		totals.input += usage.input ?? 0;
		totals.output += usage.output ?? 0;
		totals.cacheRead += usage.cacheRead ?? 0;
		totals.cacheWrite += usage.cacheWrite ?? 0;
		totals.cost += apply(usage.input ?? 0, usage.output ?? 0, usage.cacheRead ?? 0, usage.cacheWrite ?? 0, rates);
	};
	/** The catalog rates for the model that produced this entry, else the current model's. */
	const ratesFor = (provider?: string, id?: string): Rates => {
		const model = provider && id ? ctx.modelRegistry.getModelOfType("chat", provider, id) : undefined;
		return model ? catalogRates(model) : resolveRates(ctx.model as ModelRef | undefined);
	};
	for (const entry of ctx.sessionManager.getEntries()) {
		if (entry.type === "usage") add(entry.usage, ratesFor(entry.provider, entry.model));
		else if ((entry.type === "branch_summary" || entry.type === "compaction") && entry.usage)
			add(entry.usage, ratesFor());
		else if (entry.type === "message") {
			const message = entry.message as { role?: string; usage?: Usage; provider?: string; model?: string };
			if (message.role === "toolResult") add(message.usage, ratesFor());
			else if (message.role === "assistant") add(message.usage, ratesFor(message.provider, message.model));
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

/**
 * Rates of the endpoint served by `host`, when listed. `catalog` supplies the cache-write rate,
 * which the endpoints payload does not carry — inheriting it keeps a refine from making writes free.
 */
function ratesForHost(endpoints: Endpoint[], host: string | undefined, catalog: Rates): Rates | undefined {
	const endpoint = endpoints.find((e) => e.provider_name === host);
	const prompt = Number(endpoint?.pricing?.prompt);
	const completion = Number(endpoint?.pricing?.completion);
	// A missing cache price is 0, not a reason to discard the endpoint: rejecting the lot over an
	// optional field left the request on catalog rates for the whole process. `Number(undefined)` is
	// NaN, so the guard has to come before the finite check.
	const cacheRead = endpoint?.pricing?.input_cache_read === undefined ? 0 : Number(endpoint.pricing.input_cache_read);
	if (!host || !Number.isFinite(prompt) || !Number.isFinite(completion) || !Number.isFinite(cacheRead)) return undefined;
	// The endpoints payload carries no cache-write price, so it cannot refine that one. Use the
	// catalog rate rather than 0, which would make the whole session's writes free once a refine
	// landed.
	return { input: prompt * 1e6, output: completion * 1e6, cache: cacheRead * 1e6, cacheWrite: catalog.cacheWrite, label: host };
}
