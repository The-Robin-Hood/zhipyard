/**
 * Child spend: what spawned children cost, accrued outside this session's own entries.
 *
 * A spawned child runs in its own session, so zeus's `sumHistory` never sees its usage. This keeps
 * the running total in its own section and hands it to the header, which adds it to the bar.
 *
 * Kept apart from `athena` on purpose: that section's shape belongs to billing and holds *this*
 * session's requests. Folding children into it would make a restore on a branch without the child
 * record silently drop their cost, and would put two different kinds of spend in one number.
 * The persisted total is what the header shows; the per-child entries are the audit trail.
 */
import { readSection } from "./store.ts";

/** Section holding accrued child spend. Additive — never rename, or resumed sessions lose it. */
export const CHILD_SECTION = "child-spend";

/** One child's settled cost, as `spawn` reported it. */
export interface ChildSpend {
	kind: string;
	/** `provider/id` the child actually ran on, or a sentinel like `parent default`. */
	model: string;
	/** Split of {@link model}, so the spend can be metered under its own provider. */
	provider: string;
	modelId: string;
	input: number;
	output: number;
	cacheRead: number;
	cacheWrite: number;
	cost: number;
	blocked: number;
	durationMs: number;
}

/** The persisted shape: a running total plus the last few children for the audit trail. */
export interface ChildSpendRecord {
	/** Total tokens and cost across every child this session has run. */
	totalInput: number;
	totalOutput: number;
	totalCacheRead: number;
	totalCacheWrite: number;
	totalCost: number;
	count: number;
	/** Most recent first, capped at {@link KEEP} so the record cannot grow without bound. */
	recent: ChildSpend[];
}

/** How many settled children the record keeps. Enough to audit, bounded enough to append often. */
const KEEP = 20;

/** The persisted child-spend record, or undefined before any child ran. */
export function readSpend(): ChildSpendRecord | undefined {
	return readSection(CHILD_SECTION) as ChildSpendRecord | undefined;
}

export function emptySpend(): ChildSpendRecord {
	return {
		totalInput: 0,
		totalOutput: 0,
		totalCacheRead: 0,
		totalCacheWrite: 0,
		totalCost: 0,
		count: 0,
		recent: [],
	};
}

/**
 * Fold one settled child into the total. Pure: takes the previous record, returns the next.
 * The store appends it; nothing here knows about persistence.
 */
export function accrueSpend(previous: ChildSpendRecord | undefined, spend: ChildSpend): ChildSpendRecord {
	const base = previous ?? emptySpend();
	return {
		totalInput: base.totalInput + spend.input,
		totalOutput: base.totalOutput + spend.output,
		totalCacheRead: base.totalCacheRead + spend.cacheRead,
		totalCacheWrite: base.totalCacheWrite + spend.cacheWrite,
		totalCost: base.totalCost + spend.cost,
		count: base.count + 1,
		recent: [spend, ...base.recent].slice(0, KEEP),
	};
}

/**
 * Read a `spawn` tool result's `details` as a child spend, or undefined when it is not one.
 *
 * The tool result is the only channel `spawn` has into zeus, so this is where the two meet. A
 * partial result carries no `durationMs` yet — those are skipped, which is also what keeps a
 * streaming child from being accrued repeatedly.
 */
export function spendFromResult(details: unknown): ChildSpend | undefined {
	if (!details || typeof details !== "object") return undefined;
	const d = details as Record<string, unknown>;
	if (typeof d.durationMs !== "number") return undefined;
	if (typeof d.kind !== "string" || typeof d.model !== "string") return undefined;

	const usage = (d.usage ?? {}) as Record<string, unknown>;
	const num = (v: unknown): number => (typeof v === "number" && Number.isFinite(v) ? v : 0);
	// `model` is `provider/id`, except for the inheritance sentinel ("parent default"), which has no
	// provider. Splitting on the first `/` keeps a model id containing slashes intact.
	const slash = d.model.indexOf("/");
	const [provider, modelId] = slash === -1 ? ["unknown", d.model] : [d.model.slice(0, slash), d.model.slice(slash + 1)];
	return {
		kind: d.kind,
		model: d.model,
		provider,
		modelId,
		input: num(usage.input),
		output: num(usage.output),
		cacheRead: num(usage.cacheRead),
		cacheWrite: num(usage.cacheWrite),
		cost: num(d.cost),
		blocked: num(d.blocked),
		durationMs: num(d.durationMs),
	};
}
