/**
 * Context-window dashboard, rendered inline in the bar's right column.
 *
 * The full `/context` overlay was too large for the header (~68 cols x 8 rows),
 * so it is compacted to one row per category:
 *
 *   ██░░░░ Sys      12k   1.2%
 *   █░░░░░ Tools     8k   0.8%
 *   ░░░░░░ Call      0k   0.0%
 *   █░░░░░ Msgs     14k   1.4%
 *   ██████ Free    980k  98.0%
 *
 * The breakdown is computed only when context changes (see `refreshContext`),
 * never on the render path.
 */
import type { ExtensionAPI, ExtensionContext, Theme } from "@earendil-works/pi-coding-agent";
import { visibleWidth } from "@earendil-works/pi-tui";
import { state, type ContextCategory } from "./state.ts";

/** Fixed width of the right column, so the middle never shifts. */
export const RIGHT_WIDTH = 33;

/** Cells in each category bar. */
const BAR_CELLS = 6;

export const formatTokens = (n: number | null | undefined) => {
	if (n == null) return "N/A";
	if (n >= 1_000_000) return (n / 1_000_000).toFixed(1) + "M";
	if (n >= 1_000) return (n / 1_000).toFixed(1) + "K";
	return n.toString();
};

const padTo = (s: string, w: number): string => s + " ".repeat(Math.max(0, w - visibleWidth(s)));

const estimateTokens = (text: string) => Math.ceil(text.length / 4);

/** Recompute the per-category breakdown. Call after every message. */
export function refreshContext(ctx: ExtensionContext, pi: ExtensionAPI): void {
	const usage = ctx.getContextUsage();
	if (!usage || usage.tokens == null || usage.contextWindow == null || usage.percent == null) {
		state.context = undefined;
		return;
	}

	const systemPrompt = ctx.getSystemPrompt();
	const activeTools = pi.getActiveTools();
	const activeToolDefs = pi.getAllTools().filter((t) => activeTools.includes(t.name));

	let msgRaw = 0;
	let toolUseRaw = 0;
	let toolResultRaw = 0;

	for (const entry of ctx.sessionManager.getBranch()) {
		if (entry.type === "message") {
			const m = entry.message;
			if (m.role === "user") {
				if (typeof m.content === "string") msgRaw += estimateTokens(m.content);
				else if (Array.isArray(m.content)) {
					for (const p of m.content) if (p.type === "text") msgRaw += estimateTokens(p.text);
				}
			} else if (m.role === "assistant") {
				if (typeof m.content === "string") msgRaw += estimateTokens(m.content);
				else if (Array.isArray(m.content)) {
					for (const p of m.content) {
						if (p.type === "text") msgRaw += estimateTokens(p.text);
						if (p.type === "toolCall") toolUseRaw += estimateTokens(JSON.stringify(p));
					}
				}
			} else if (m.role === "toolResult") {
				if (Array.isArray(m.content)) {
					for (const p of m.content) if (p.type === "text") toolResultRaw += estimateTokens(p.text);
				}
			} else if (m.role === "bashExecution") {
				toolUseRaw += estimateTokens(m.command || "");
			}
		} else if (entry.type === "branch_summary" || entry.type === "compaction") {
			msgRaw += estimateTokens(entry.summary || "");
		}
	}

	const actual = usage.tokens;
	const limit = usage.contextWindow;

	// Scale the char/4 estimates to the provider's real token count.
	const systemRaw = estimateTokens(systemPrompt);
	const toolDefsRaw = estimateTokens(JSON.stringify(activeToolDefs));
	const totalRaw = systemRaw + toolDefsRaw + msgRaw + toolUseRaw + toolResultRaw;
	const ratio = totalRaw > 0 ? actual / totalRaw : 1;
	const scale = (n: number) => Math.round(n * ratio);

	const categories: ContextCategory[] = [
		{ label: "Sys", value: scale(systemRaw), color: "muted" },
		{ label: "Tools", value: scale(toolDefsRaw), color: "dim" },
		{ label: "Call", value: scale(toolUseRaw + toolResultRaw), color: "success" },
		{ label: "Msgs", value: scale(msgRaw), color: "accent" },
		{ label: "Free", value: Math.max(0, limit - actual), color: "borderMuted" },
	];

	state.context = { actual, limit, percent: usage.percent, categories };
}

/** Right column: one dashboard row per category. Empty when usage is unknown. */
export function contextRows(theme: Theme): string[] {
	const usage = state.context;
	if (!usage) return [];
	return usage.categories.map((cat) => {
		const share = usage.limit > 0 ? cat.value / usage.limit : 0;
		let filled = Math.round(share * BAR_CELLS);
		if (filled === 0 && cat.value > 0) filled = 1;
		filled = Math.min(filled, BAR_CELLS);
		const bar =
			theme.fg(cat.color, " ■".repeat(filled)) + theme.fg("borderMuted", " □".repeat(BAR_CELLS - filled));
		const label = theme.fg("muted", cat.label.padEnd(5));
		const tokens = theme.fg("accent", formatTokens(cat.value).padStart(5));
		const pct = theme.fg("dim", `(${(share * 100).toFixed(1)}%)`.padStart(8));
		return padTo(`${label}${bar} ${tokens} ${pct}`, RIGHT_WIDTH);
	});
}
