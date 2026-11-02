/** Shapes athena owns. Type-only module — safe to import from any daemon. */

/** Token counts of one billed request, as reported by the provider. */
export interface Usage {
	input?: number;
	output?: number;
	cacheRead?: number;
	cacheWrite?: number;
}

/** The model facts athena needs to price a request; sent by the caller. */
export interface ModelRef {
	id: string;
	provider: string;
	cost: { input: number; output: number; cacheRead: number };
}

/** One billed request plus the running session totals, persisted by hestia
 * under the `athena` section of `zeus-data`. */
export interface BillRecord {
	provider: { name: string; inputCostPerM: number; outputCostPerM: number; cacheCostPerM: number };
	inputToken: number;
	outputToken: number;
	cacheReadToken: number;
	cacheWriteToken: number;
	cost: number;
	totalInputToken: number;
	totalOutputToken: number;
	totalCacheReadToken: number;
	totalCacheWriteToken: number;
	totalCost: number;
}
