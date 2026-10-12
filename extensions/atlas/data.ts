/** Skill and extension counts, and the pi update check. */
import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import type { AssistantMessage } from "@earendil-works/pi-ai";
import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import { VERSION, getAgentDir, loadSkillsFromDir } from "@earendil-works/pi-coding-agent";
import { state } from "./state.ts";
import { logger } from "./logger.ts";

/** A source path that names real code, not a built-in (`builtin:read`) or inline tool. */
const isRealPath = (path: string | undefined): path is string =>
	!!path && !path.startsWith("builtin:") && !path.startsWith("mcp:") && !path.startsWith("<");

/**
 * Count loaded extensions by the source files that registered a command or a tool.
 * Pi exposes no "loaded extensions" API, so an extension that registers neither is
 * not counted.
 */
function countExtensions(pi: ExtensionAPI): number {
	const paths = new Set<string>();
	for (const command of pi.getCommands()) {
		if (command.source === "extension" && isRealPath(command.sourceInfo.path)) {
			paths.add(command.sourceInfo.path);
		}
	}
	for (const tool of pi.getAllTools()) {
		if (isRealPath(tool.sourceInfo?.path)) paths.add(tool.sourceInfo.path);
	}
	return paths.size;
}

/** Every directory pi discovers skills from, including package-provided skill dirs. */
function skillRoots(agentDir: string, cwd: string, settings: ReturnType<ExtensionAPI["getSettings"]>): Set<string> {
	const roots = new Set<string>([
		join(agentDir, "skills"),
		join(homedir(), ".agents", "skills"),
		join(cwd, ".pi", "skills"),
	]);
	for (const source of settings.skills ?? []) roots.add(source);
	for (const entry of settings.packages ?? []) {
		const source = typeof entry === "string" ? entry : entry.source;
		if (source.startsWith("npm:")) roots.add(join(agentDir, "npm", "node_modules", source.slice(4), "skills"));
		else if (source.startsWith("git:")) roots.add(join(agentDir, "git", source.slice(4), "skills"));
	}
	return roots;
}

/** Count loaded skills from disk. Matches pi's own startup listing. */
function countSkills(pi: ExtensionAPI, cwd: string): number {
	try {
		const agentDir = getAgentDir();
		const found = new Set<string>();
		for (const root of skillRoots(agentDir, cwd, pi.getSettings())) {
			if (!existsSync(root)) continue;
			for (const skill of loadSkillsFromDir({ dir: root, source: "atlas" }).skills) found.add(skill.filePath);
		}
		return found.size;
	} catch {
		return 0;
	}
}

/** Refresh the counts shown on the bar. */
export function refreshMeta(pi: ExtensionAPI, cwd: string): void {
	state.skills = countSkills(pi, cwd);
	state.extensions = countExtensions(pi);
}

/**
 * Sum tokens over every billed request, like pi's own footer: every entry is
 * billed once, and a resumed session shows its old totals with no new request.
 * Cost is not taken from the entries; it is recomputed at the current provider's
 * live rates (see `applyCost`), with cache tokens excluded.
 */
export function refreshStats(ctx: ExtensionContext): void {
	let input = 0;
	let output = 0;
	let cacheRead = 0;
	let cacheWrite = 0;
	const add = (usage: { input: number; output: number; cacheRead?: number; cacheWrite?: number } | undefined) => {
		if (!usage) return;
		input += usage.input;
		output += usage.output;
		cacheRead += usage.cacheRead ?? 0;
		cacheWrite += usage.cacheWrite ?? 0;
	};
	for (const entry of ctx.sessionManager.getEntries()) {

		let actualEntry: any;
		try {
			actualEntry = JSON.parse(JSON.stringify(entry));
		} catch {
			actualEntry = entry;
		}

		logger(`refreshStats entry ${entry.usage} ${JSON.stringify(actualEntry)}`);
		if (entry.type === "usage") {
			add(entry.usage);
		} else if ((entry.type === "branch_summary" || entry.type === "compaction") && entry.usage) {
			add(entry.usage);
		} else if (entry.type === "message") {
			if (entry.message.role === "toolResult") add(entry.message.usage);
			else if (entry.message.role === "assistant") add((entry.message as AssistantMessage).usage);
		}
	}
	state.stats = { input, output, cacheRead, cacheWrite, cost: applyCost(input, output,cacheRead) };
}

/** Session cost at the current provider's per-M rates; cache tokens excluded. */
export function applyCost(input: number, output: number,cacheRead: number): number {
	const rates = state.pricing;
	return rates ? (input * rates.input + output * rates.output + cacheRead * rates.cache) / 1e6 : 0;
}

/** Durable per-request usage record appended to the session file as `zeus-data`. */
export interface AtlasData {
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

/**
 * Persist one billed message's usage to the session file via `pi.appendEntry`.
 * Totals are `state.stats` (refreshed just before this call, so it excludes the
 * current message) plus the request itself. Reads the existing calculation
 * results only; it changes no logic.
 */
export function persistUsage(
	pi: ExtensionAPI,
	ctx: ExtensionContext,
	usage: { input?: number; output?: number; cacheRead?: number; cacheWrite?: number } | undefined,
): void {
	if (!usage) return;
	const input = usage.input ?? 0;
	const output = usage.output ?? 0;
	const cacheRead = usage.cacheRead ?? 0;
	const cacheWrite = usage.cacheWrite ?? 0;
	const totals = {
		input: state.stats.input + input,
		output: state.stats.output + output,
		cacheRead: state.stats.cacheRead + cacheRead,
		cacheWrite: state.stats.cacheWrite + cacheWrite,
	};
	// Fall back to the catalog rates when the routed provider's prices are not known yet.
	const model = ctx.model;
	const pricing = state.pricing ?? {
		input: model?.cost.input ?? 0,
		output: model?.cost.output ?? 0,
		cache: model?.cost.cacheRead ?? 0,
		label: model?.provider ?? "unknown",
	};
	pi.appendEntry<AtlasData>("zeus-data", {
		provider: {
			name: pricing.label,
			inputCostPerM: pricing.input,
			outputCostPerM: pricing.output,
			cacheCostPerM: pricing.cache,
		},
		inputToken: input,
		outputToken: output,
		cacheReadToken: cacheRead,
		cacheWriteToken: cacheWrite,
		cost: applyCost(input, output, cacheRead),
		totalInputToken: totals.input,
		totalOutputToken: totals.output,
		totalCacheReadToken: totals.cacheRead,
		totalCacheWriteToken: totals.cacheWrite,
		totalCost: applyCost(totals.input, totals.output, totals.cacheRead),
	});
}

/** The most recent persisted `zeus-data` record on the current branch, or undefined. */
export function lastAtlasData(ctx: ExtensionContext): AtlasData | undefined {
	const entries = ctx.sessionManager.getBranch();
	for (let i = entries.length - 1; i >= 0; i--) {
		const entry = entries[i];
		if (entry.type === "custom" && entry.customType === "zeus-data") return entry.data as AtlasData;
	}
	return undefined;
}

/**
 * Seed state from the last persisted record on session start, resume, or
 * reload: provider name, its rates (so the first cost is not 0), and the
 * cumulative totals. Call after `refreshStats` so the persisted numbers win.
 */
export function restoreAtlasData(ctx: ExtensionContext): void {
	const data = lastAtlasData(ctx);
	if (!data) return;
	state.last = data;
	state.provider = data.provider.name;
	state.pricing = {
		input: data.provider.inputCostPerM,
		output: data.provider.outputCostPerM,
		cache: data.provider.cacheCostPerM,
		label: data.provider.name,
	};
	state.stats = {
		input: data.totalInputToken,
		output: data.totalOutputToken,
		cacheRead: data.totalCacheReadToken,
		cacheWrite: data.totalCacheWriteToken,
		cost: data.totalCost,
	};
}

/** Last request and cumulative totals, as persisted by `persistUsage`. */
export function formatAtlasData(d: AtlasData): string {
	const n = (v: number) => v.toLocaleString("en-US");
	return [
		`Provider: ${d.provider.name}`,
		`Last request: in ${n(d.inputToken)}, out ${n(d.outputToken)}, cache read ${n(d.cacheReadToken)}, cache write ${n(d.cacheWriteToken)} — $${d.cost.toFixed(4)}`,
		`Session: in ${n(d.totalInputToken)}, out ${n(d.totalOutputToken)}, cache read ${n(d.totalCacheReadToken)}, cache write ${n(d.totalCacheWriteToken)} — $${d.totalCost.toFixed(4)}`,
	].join("\n");
}

/** True when `a` is a higher release than `b`. Prerelease suffixes are ignored. */
function isNewer(a: string, b: string): boolean {
	const pa = a.split("-")[0].split(".").map(Number);
	const pb = b.split("-")[0].split(".").map(Number);
	for (let i = 0; i < 3; i++) {
		if ((pa[i] ?? 0) !== (pb[i] ?? 0)) return (pa[i] ?? 0) > (pb[i] ?? 0);
	}
	return false;
}

/** Ask npm for the latest pi release. Off the render path; re-renders when it lands. */
export async function checkUpdate(): Promise<void> {
	if (process.env.PI_OFFLINE) return;
	try {
		const res = await fetch("https://registry.npmjs.org/@earendil-works/pi-coding-agent/latest", {
			signal: AbortSignal.timeout(4000),
		});
		if (!res.ok) return;
		const data = (await res.json()) as { version?: unknown };
		if (typeof data.version === "string" && isNewer(data.version, VERSION)) {
			state.latestVersion = data.version;
			state.tui?.requestRender();
		}
	} catch {
		// Offline or slow: keep the bar without the update marker.
	}
}
