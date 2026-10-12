/** Upstream provider name and its per-M pricing for the current request. */
import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import { applyCost } from "./data.ts";
import { state } from "./state.ts";

interface Endpoint {
	provider_name: string;
	pricing?: { prompt?: string; completion?: string; input_cache_read?: string}
}

/** Endpoint lists per OpenRouter model id, shared across hosts. */
const endpointsCache = new Map<string, Promise<Endpoint[]>>();

function fetchEndpoints(modelId: string): Promise<Endpoint[]> {
	let p = endpointsCache.get(modelId);
	if (p) return p;
	p = fetch(`https://openrouter.ai/api/v1/models/${modelId}/endpoints`, {
		signal: AbortSignal.timeout(8000),
		headers: { Accept: "application/json" },
	})
		.then((res) =>
			res.ok
				? (res.json() as Promise<{ data?: { endpoints?: Endpoint[] } }>)
				: Promise.reject(new Error(`OpenRouter ${res.status}`)),
		)
		.then((body) => body.data?.endpoints ?? []);
	endpointsCache.set(modelId, p);
	p.catch(() => endpointsCache.delete(modelId));
	return p;
}

/**
 * Set the per-M input/output rates of the provider that serves the current
 * model: the routed OpenRouter host when known, else the pi catalog rates of
 * the model itself (base tier). Cache tokens are excluded from the cost.
 */
export async function refreshPricing(ctx: ExtensionContext): Promise<void> {
	const model = ctx.model;
	if (!model) return;
	let rates: { input: number; output: number; cache:number; label: string } | undefined;
	if (model.provider === "openrouter") {
		const host = state.provider;
		if (!host) return; // routed host not revealed yet; cost stays 0 until it is
		try {
			const ep = (await fetchEndpoints(model.id)).find((e) => e.provider_name === host);
			const prompt = Number(ep?.pricing?.prompt);
			const completion = Number(ep?.pricing?.completion);
			const input_cache_read = Number(ep?.pricing?.input_cache_read);
			if (!Number.isFinite(prompt) || !Number.isFinite(completion) || !Number.isFinite(input_cache_read)) return;
			rates = { input: prompt * 1e6, output: completion * 1e6, cache: input_cache_read * 1e6,label: host };
		} catch {
			return; // offline or slow: keep whatever rates are already shown
		}
	} else {
		rates = { input: model.cost.input * 1e6, output: model.cost.output * 1e6,cache:0, label: model.provider };
	}
	if (
		state.pricing?.label !== rates.label ||
		state.pricing?.input !== rates.input ||
		state.pricing?.output !== rates.output ||
		state.pricing?.cache !== rates.cache 
	) {
		state.pricing = rates;
		state.stats.cost = applyCost(state.stats.input, state.stats.output,state.stats.cacheRead)
		state.tui?.requestRender();
	}
}

/**
 * Cache the upstream provider that served the latest OpenRouter request.
 *
 * OpenRouter routes one model slug to many upstreams, and each upstream has
 * its own price. So pi's catalog cost is not the actual cost. OpenRouter puts
 * the routed provider on every stream chunk as a plain `provider` field; no
 * opt-in header needed. The name is shown next to the cost in the bar, and its
 * live prices feed the cost calculation.
 */
export function registerProvider(pi: ExtensionAPI): void {
	pi.on("provider_stream_event", (event, ctx) => {
		if (event.provider !== "openrouter") return;
		const name = (event.data as { provider?: string }).provider;
		if (name && state.provider !== name) {
			state.provider = name;
			void refreshPricing(ctx);
			state.tui?.requestRender();
		}
	});
}
