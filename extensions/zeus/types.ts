/** Shapes billing owns. Type-only module — safe to import from anywhere in zeus. */

/** Token counts of one billed request, as reported by the provider. */
export interface Usage {
	input?: number;
	output?: number;
	cacheRead?: number;
	cacheWrite?: number;
}

/** The model facts billing needs to price a request; sent by the caller. */
export interface ModelRef {
	id: string;
	provider: string;
	cost: { input: number; output: number; cacheRead: number; cacheWrite: number };
}

/** One billed request plus the running session totals, persisted under the
 * `athena` section of `zeus-data`. */
export interface BillRecord {
	provider: { name: string; inputCostPerM: number; outputCostPerM: number; cacheCostPerM: number; cacheWriteCostPerM?: number };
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

export interface ContextCategory {
	label: string;
	value: number;
	color: "muted" | "dim" | "success" | "accent" | "borderMuted";
}

/** The skin's persisted choices, under the `iris` section of `zeus-data`. */
export interface SkinRecord {
	themeAdopted?: boolean;
}
