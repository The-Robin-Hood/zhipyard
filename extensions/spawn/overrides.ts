/**
 * The persisted profile table: what `spawn` actually runs on.
 *
 * Written whole from `profiles.ts` the first time the extension loads without it, then owned by the
 * file. From that point `profiles.ts` is a *seed*, not a live config: editing it does nothing for a
 * kind the file already defines. `/spawn-profiles reset` deletes the file and lets the seed apply
 * again — that is the only path back.
 *
 * JSON wins outright, per field. A field the file omits falls back to `profiles.ts`, so a hand-edit
 * that deletes a line is recoverable without a reset.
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

/** An entry as stored. Optional per field, so a hand-edit can drop a line and fall back. */
export type ProfilePatch = Partial<SpawnProfile>;

/** Where the agent keeps its config. `PI_CODING_AGENT_DIR` when set, so a check can redirect it. */
export function agentDir(): string {
	return process.env.PI_CODING_AGENT_DIR || join(homedir(), ".config", "agent");
}

export function overridesPath(): string {
	return join(agentDir(), OVERRIDES_FILE);
}

/** Read the file. A missing file is an empty table; a corrupt one is reported, never trusted. */
export function readOverrides(onError?: (message: string) => void): Record<string, ProfilePatch> {
	let text: string;
	try {
		text = readFileSync(overridesPath(), "utf8");
	} catch {
		return {};
	}
	try {
		const parsed: unknown = JSON.parse(text);
		if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
			onError?.(`${overridesPath()} is not a JSON object`);
			return {};
		}
		const out: Record<string, ProfilePatch> = {};
		for (const [kind, value] of Object.entries(parsed as Record<string, unknown>)) {
			const patch = sanitize(value);
			if (patch) out[kind] = patch;
		}
		return out;
	} catch (error) {
		onError?.(`${overridesPath()} does not parse: ${error instanceof Error ? error.message : String(error)}`);
		return {};
	}
}

/** True when the file exists, whatever its contents. A corrupt file must not be overwritten blind. */
export function overridesExist(): boolean {
	try {
		readFileSync(overridesPath(), "utf8");
		return true;
	} catch {
		return false;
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
export function loadOverrides(
	base: Record<string, SpawnProfile>,
	onError?: (message: string) => void,
): number {
	const stored = readOverrides(onError);

	if (Object.keys(stored).length === 0) {
		// Seed the file on first run. A corrupt file also reads as empty, so only write when there is
		// nothing there — overwriting a file the user hand-edited would lose it.
		if (!overridesExist()) {
			writeOverrides(base, onError);
			for (const [kind, profile] of Object.entries(base)) overrideProfile(kind, profile);
			return Object.keys(base).length;
		}
		// Corrupt: say so, keep the seed. The file stays put until the user fixes or resets it.
		onError?.("keeping profiles.ts; fix or reset that file");
		for (const [kind, profile] of Object.entries(base)) overrideProfile(kind, profile);
		return 0;
	}

	let applied = 0;
	for (const [kind, patch] of Object.entries(stored)) {
		// A kind the file defines and the seed does not is created; a missing field falls back.
		const existing = base[kind] ?? { description: (patch.description as string) ?? kind };
		overrideProfile(kind, { ...existing, ...patch });
		applied++;
	}
	return applied;
}
