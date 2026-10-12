/**
 * athena — the factory's calculator. Owns all pricing and math: which provider
 * serves a request, what it costs per M, and the running session totals. Every
 * other daemon asks instead of computing.
 *
 *   athena:bill { usage?, model }   price + bill this request, persist via
 *                                   hestia under the `athena` section; when
 *                                   upstream rates are still unknown the
 *                                   catalog rates are used and refined once
 *                                   the OpenRouter endpoint fetch lands.
 *   provider_stream_event           captures the routed upstream host herself.
 *   (totals come from a full history scan at bill time; no seeding needed.)
 *
 * No per-request fetching: endpoint lists are cached per model per session.
 */

import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import type { BillRecord, ModelRef, Usage } from "./types.ts";

const OPENROUTER_ENDPOINTS = "https://openrouter.ai/api/v1/models";
const SECTION = "athena";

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

export default function athena(pi: ExtensionAPI) {
	let ctx: ExtensionContext | undefined;
	/** Routed upstream that served the latest OpenRouter request, when known. */
	let host: string | undefined;
	/** Resolved upstream rates per model+host, fetched once per session. */
	const rateCache = new Map<string, Rates>();
	/** In-flight endpoint fetches, so the first bill per model dedupes. */
	const fetching = new Map<string, Promise<void>>();

	pi.on("session_start", (_event, sessionCtx) => {
		ctx = sessionCtx;
		host = undefined;
	});

	pi.on("session_shutdown", () => {
		ctx = undefined;
	});

	// OpenRouter puts the routed upstream on every stream chunk; she needs it
	// to price correctly, so she watches instead of being told.
	pi.on("provider_stream_event", (event) => {
		if (event.provider !== "openrouter") return;
		const name = (event.data as { provider?: string }).provider;
		if (name) host = name;
	});

	pi.events.on("athena:bill", (req) => {
		const { usage, model } = req as { usage?: Usage; model?: ModelRef };
		if (!ctx) return;
		// Snapshot the history once; the refine rewrite reuses it, so a session
		// entry landing between bill and refine cannot double-count.
		const totals = sumHistory(ctx);
		writeBill(pi, usage, model, totals);

		// Refine once per model+host when the upstream rates are not resolved
		// yet: fetch the endpoint list, then rewrite at the true rates.
		const cacheKey = model?.provider === "openrouter" && host ? `${model.id}@${host}` : undefined;
		if (cacheKey && !rateCache.has(cacheKey) && !fetching.has(cacheKey)) {
			const key = cacheKey;
			const [id] = key.split("@");
			const task = fetchEndpoints(id)
				.then((endpoints) => {
					const rates = ratesForHost(endpoints, host);
					if (rates) rateCache.set(key, rates);
					writeBill(pi, usage, model, totals);
				})
				.catch(() => {
					// Offline or slow: the catalog-rate record already persisted.
				})
				.finally(() => {
					fetching.delete(key);
				});
			fetching.set(key, task);
		}
	});

	/** Price one request against the snapshotted history, persist via hestia. */
	function writeBill(pi: ExtensionAPI, usage: Usage | undefined, model: ModelRef | undefined, totals: Totals): void {
		const input = usage?.input ?? 0;
		const output = usage?.output ?? 0;
		const cacheRead = usage?.cacheRead ?? 0;
		const cacheWrite = usage?.cacheWrite ?? 0;
		const rates = resolveRates(model);
		const record: BillRecord = {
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
		pi.events.emit("hestia:write", { daemon: SECTION, data: record });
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

	/** Session cost at the given per-M rates; cache tokens excluded. */
	function apply(input: number, output: number, cacheRead: number, rates: Rates): number {
		return (input * rates.input + output * rates.output + cacheRead * rates.cache) / 1e6;
	}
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

/** Endpoint lists per OpenRouter model id; one fetch per model per session. */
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
