/**
 * Display data for the bar. Atlas computes nothing here: usage, pricing and
 * cost live in athena, persisted by hestia; atlas reads the `athena` section
 * of `zeus-data` and copies it into its render state.
 */
import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { VERSION, getAgentDir, loadSkillsFromDir } from "@earendil-works/pi-coding-agent";
import type { BillRecord } from "../athena/types.ts";
import { state } from "./state.ts";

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
