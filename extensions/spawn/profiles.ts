/**
 * Spawn profiles: what a `kind` resolves to.
 *
 * A profile is a named decision — model, thinking level, mode, tools — so the model asks for a
 * *kind of work* and gets the right answer without anyone choosing a model at run time. Resolution
 * is a lookup with a deliberate miss: an unconfigured kind errors and names what is configured.
 * Silently inheriting the parent model is the one behavior that makes this tool worse than none,
 * because a `review` would quietly run on whatever the parent happened to be using.
 */
import type { Mode } from "../frontliner/prompt/index.ts";

/** Thinking levels pi accepts, weakest to strongest. `Spawn.thinkingCeiling` bounds every profile. */
export const THINKING = ["off", "low", "medium", "high"] as const;
export type Thinking = (typeof THINKING)[number];

export interface SpawnProfile {
	/**
	 * `provider/id`, or the literal `inherit` for the parent session's model. Absent means the
	 * default profile's model, or the parent when no default sets one.
	 */
	model?: string;
	thinking?: Thinking;
	/** The frontliner mode this child runs in. Absent routes the child heuristically. */
	mode?: Mode;
	/** Child tool allowlist. Absent leaves the child's roster to frontliner, as the parent's is. */
	tools?: string[];
	/** One line the model sees in the tool schema, so it knows when to pick this kind. */
	description: string;
}

/**
 * The switchboard. Edit this first — the file is the menu, `/spawn-profiles` is the reader.
 * `default` is the fallback for a call that passes no `kind`, and the source of a model for a
 * profile that names none.
 */
export const SPAWN: {
	enabled: boolean;
	/** Hard bound on every profile's thinking level. `max` is not offered; this is the ceiling. */
	thinkingCeiling: Thinking;
	/** Wall-clock limit for one child. A foreground child that hangs takes the parent turn with it. */
	timeoutMs: number;
	profiles: Record<string, SpawnProfile>;
} = {
	enabled: true,
	thinkingCeiling: "high",
	timeoutMs: 15 * 60 * 1000,
	profiles: {
		default: {
			description: "General work with no specialist framing. Use when no other kind fits.",
			thinking: "medium",
		},
		review: {
			model: "openrouter/z-ai/glm-5.2",
			description: "Read-only review of a change, plan or diff. Finds what breaks and why.",
			thinking: "high",
			mode: "planning",
			tools: ["read", "grep", "find", "ls"],
		},
		scout: {
			description: "Map unfamiliar code: entry points, data flow, where work should start.",
			thinking: "low",
			mode: "research",
			tools: ["read", "grep", "find", "ls"],
		},
		implement: {
			description: "Make a scoped code change and report how it was verified.",
			thinking: "high",
			mode: "coding",
		},
	},
};

/** One problem with one profile, surfaced at session start rather than at use. */
export interface ProfileDiagnostic {
	kind: string;
	level: "error" | "warning";
	message: string;
}

const rank = (t: Thinking): number => THINKING.indexOf(t);

/** Clamp a requested level to the configured ceiling. */
export function clampThinking(requested: Thinking | undefined, ceiling: Thinking): Thinking | undefined {
	if (requested === undefined) return undefined;
	return rank(requested) > rank(ceiling) ? ceiling : requested;
}

/**
 * Check the profiles against the live model registry. `known` is the set of `provider/id` strings
 * the session can actually reach; model names rot as providers rename and backends swap, so this
 * runs every session instead of trusting the file.
 */
export function validateProfiles(
	profiles: Record<string, SpawnProfile>,
	known: ReadonlySet<string>,
): ProfileDiagnostic[] {
	const diagnostics: ProfileDiagnostic[] = [];
	const kinds = Object.keys(profiles);

	if (kinds.length === 0) {
		diagnostics.push({ kind: "(all)", level: "error", message: "no profiles configured" });
		return diagnostics;
	}

	for (const [kind, profile] of Object.entries(profiles)) {
		if (!profile.description?.trim()) {
			diagnostics.push({ kind, level: "error", message: "missing description — the model cannot pick an undescribed kind" });
		}
		if (profile.model !== undefined && profile.model !== "inherit" && !known.has(profile.model)) {
			diagnostics.push({
				kind,
				level: "warning",
				message: `unknown model ${profile.model} — falls back to the default profile's model`,
			});
		}
		if (profile.thinking !== undefined && rank(profile.thinking) > rank(SPAWN.thinkingCeiling)) {
			diagnostics.push({
				kind,
				level: "warning",
				message: `thinking ${profile.thinking} clamped to ceiling ${SPAWN.thinkingCeiling}`,
			});
		}
	}

	return diagnostics;
}

/** True when nothing blocks spawn outright. Warnings still spawn, with the fallback they name. */
export function profilesOk(diagnostics: ProfileDiagnostic[]): boolean {
	return !diagnostics.some((d) => d.level === "error");
}

/**
 * Session-only overrides: what `/spawn-profiles` changed in this process.
 *
 * Kept apart from `SPAWN.profiles` so a restart cannot inherit an experiment. `resolveKind` reads
 * the effective table; the file stays the source of truth for a fresh process.
 */
const overrides = new Map<string, SpawnProfile>();

/** Profiles as they are now: the file's entries, with this session's edits applied. */
export function effectiveProfiles(): Record<string, SpawnProfile> {
	return { ...SPAWN.profiles, ...Object.fromEntries(overrides) };
}

/** Replace one profile for this session only. Unknown kinds are created. */
export function overrideProfile(kind: string, profile: SpawnProfile): void {
	overrides.set(kind, profile);
}

/** Undo every session edit, so the file's table applies again. */
export function clearOverrides(): void {
	overrides.clear();
}

export function hasOverrides(): boolean {
	return overrides.size > 0;
}

export type Resolution =
	| { ok: true; kind: string; model: string | undefined; thinking: Thinking | undefined; mode: Mode | undefined; tools: string[] | undefined }
	| { ok: false; reason: string };

/**
 * Resolve a requested kind. The `default` profile supplies anything the named one omits, and an
 * unknown kind is an error that names the alternatives — a model that invented a kind is guessing,
 * and a typo must not silently downgrade a review to general work.
 */
export function resolveKind(
	requested: string | undefined,
	profiles: Record<string, SpawnProfile>,
	parentModel: string | undefined,
): Resolution {
	const kind = requested ?? "default";
	const profile = profiles[kind];
	if (!profile) {
		const known = Object.keys(profiles).join(", ");
		return { ok: false, reason: `unknown kind "${kind}" — configured kinds are: ${known}` };
	}

	const fallback = profiles.default;
	const model = profile.model ?? fallback?.model ?? parentModel;
	const thinking = clampThinking(profile.thinking ?? fallback?.thinking, SPAWN.thinkingCeiling);

	return {
		ok: true,
		kind,
		model: model === "inherit" ? parentModel : model,
		thinking,
		mode: profile.mode,
		tools: profile.tools,
	};
}
