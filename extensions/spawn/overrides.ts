/**
 * Persisted profile overrides: what `/spawn-profiles` changed, kept across sessions.
 *
 * Sparse on purpose. The file holds only the fields you edited, so `profiles.ts` stays readable as
 * the defaults and deleting the JSON restores them. A full copy would make two tables that disagree
 * the moment either is edited.
 *
 * Precedence is JSON over TS, per field: an override that sets `model` leaves `thinking` to the file.
 * That is what makes an override additive rather than a fork.
 *
 * Every failure is non-fatal. A corrupt or unreadable file means "no overrides", never a package
 * that fails to load — a config file you cannot parse must not take the tool with it.
 */
import { readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { MODES } from "../frontliner/prompt/modes.ts";
import type { Mode } from "../frontliner/prompt/index.ts";
import { overrideProfile, type SpawnProfile, THINKING, type Thinking } from "./profiles.ts";

/** The file's name under the agent dir. Changing it orphans every override already written. */
export const OVERRIDES_FILE = "spawn-profiles.json";

/** An edit as stored: every field optional, because sparse. */
export type ProfilePatch = Partial<Omit<SpawnProfile, "description">> & { description?: string };

/** Where the agent keeps its config. `PI_CODING_AGENT_DIR` when set, so a check can redirect it. */
export function agentDir(): string {
	return process.env.PI_CODING_AGENT_DIR || join(homedir(), ".config", "agent");
}

export function overridesPath(): string {
	return join(agentDir(), OVERRIDES_FILE);
}

/** Read the file. A missing or broken file is an empty table, not an error. */
export function readOverrides(): Record<string, ProfilePatch> {
	let text: string;
	try {
		text = readFileSync(overridesPath(), "utf8");
	} catch {
		return {};
	}
	try {
		const parsed: unknown = JSON.parse(text);
		if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return {};
		const out: Record<string, ProfilePatch> = {};
		for (const [kind, value] of Object.entries(parsed as Record<string, unknown>)) {
			const patch = sanitize(value);
			if (patch) out[kind] = patch;
		}
		return out;
	} catch {
		return {};
	}
}

/** Write the file whole. A write failure is reported to `onError`, never thrown at a tool call. */
export function writeOverrides(
	overrides: Record<string, ProfilePatch>,
	onError?: (message: string) => void,
): void {
	try {
		writeFileSync(overridesPath(), `${JSON.stringify(overrides, null, "\t")}\n`, "utf8");
	} catch (error) {
		onError?.(`could not write ${overridesPath()}: ${error instanceof Error ? error.message : String(error)}`);
	}
}

/** One stored entry, with unknown fields and bad values dropped rather than trusted. */
function sanitize(value: unknown): ProfilePatch | undefined {
	if (!value || typeof value !== "object" || Array.isArray(value)) return undefined;
	const raw = value as Record<string, unknown>;
	const patch: ProfilePatch = {};

	if (typeof raw.model === "string" && raw.model.trim()) patch.model = raw.model.trim();
	if (typeof raw.thinking === "string" && (THINKING as readonly string[]).includes(raw.thinking)) {
		patch.thinking = raw.thinking as Thinking;
	}
	if (typeof raw.mode === "string" && raw.mode in MODES) patch.mode = raw.mode as Mode;
	if (typeof raw.description === "string" && raw.description.trim()) patch.description = raw.description.trim();
	if (Array.isArray(raw.tools)) {
		const tools = raw.tools.filter((t): t is string => typeof t === "string" && t.trim().length > 0);
		if (tools.length > 0) patch.tools = tools;
	}

	return Object.keys(patch).length > 0 ? patch : undefined;
}

/**
 * Load the file into the live table. Called once at module load, so a fresh process sees persisted
 * edits before the first `spawn`. A kind the file has and `profiles.ts` does not is created.
 */
export function loadOverrides(base: Record<string, SpawnProfile>): number {
	const stored = readOverrides();
	let applied = 0;
	for (const [kind, patch] of Object.entries(stored)) {
		const existing = base[kind] ?? { description: kind };
		overrideProfile(kind, { ...existing, ...patch });
		applied++;
	}
	return applied;
}
