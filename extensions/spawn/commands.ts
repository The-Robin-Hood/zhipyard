/**
 * `/spawn-profiles` — read the profile table, and change it for every session.
 *
 * Two layers. `profiles.ts` is the shipped default; the JSON file under the agent dir holds only the
 * fields you edited, and wins per field. So an edit is additive (change a model, keep the mode) and
 * `/spawn-profiles reset` restores the defaults by deleting the file.
 *
 * Model and mode are pickers, not text prompts: a model name is the one thing here that rots and the
 * one thing you cannot type from memory, and a mode has exactly seven legal values.
 */
import type { ExtensionAPI, ExtensionContext, Theme } from "@earendil-works/pi-coding-agent";
import { unlinkSync } from "node:fs";
import type { TUI } from "@earendil-works/pi-tui";
import { MODES } from "../frontliner/prompt/modes.ts";
import { createModelPicker, createOptionPicker, type ModelChoice } from "./picker.ts";
import {
	loadOverrides,
	OVERRIDES_FILE,
	overridesExist,
	overridesPath,
	readOverrides,
	writeOverrides,
	type ProfilePatch,
} from "./overrides.ts";
import {
	clearOverrides,
	effectiveProfiles,
	hasOverrides,
	overrideProfile,
	SPAWN,
	THINKING,
	type ProfileDiagnostic,
	type SpawnProfile,
} from "./profiles.ts";

/** What one kind can be edited for. Ordered as the menu shows them. */
const FIELDS = ["model", "thinking", "mode", "description"] as const;
type Field = (typeof FIELDS)[number];

export function registerProfilesCommand(pi: ExtensionAPI, diagnostics: () => ProfileDiagnostic[]): void {
	pi.registerCommand("spawn-profiles", {
		description: "Show spawn profiles and edit them for every session",
		handler: async (args: string, ctx: ExtensionContext) => {
			const verb = args.trim();

			if (verb === "reset") {
				// Reset is a delete: the seed writes a fresh file on the next load.
				if (!overridesExist()) {
					ctx.ui.notify("spawn: no profiles file — profiles.ts already applies", "info");
					return;
				}
				let removed = "";
				try {
					unlinkSync(overridesPath());
					removed = overridesPath();
				} catch (error) {
					ctx.ui.notify(`spawn: could not delete ${overridesPath()}: ${(error as Error).message}`, "warning");
					return;
				}
				clearOverrides();
				// Re-seed immediately so this process matches the next one.
				loadOverrides(SPAWN.profiles);
				ctx.ui.notify(`spawn: deleted ${removed} — profiles.ts applies again`, "info");
				return;
			}

			const profiles = effectiveProfiles();
			const kinds = Object.keys(profiles);

			if (ctx.mode !== "tui" || verb === "list") {
				ctx.ui.notify(describe(profiles, diagnostics()), "info");
				return;
			}

			const kind = verb && kinds.includes(verb) ? verb : await chooseKind(ctx, kinds);
			if (!kind) return;

			const field = await chooseField(ctx, kind, profiles[kind]);
			if (!field) return;

			const value = await edit(ctx, kind, field, profiles[kind]);
			if (value === undefined) return;

			const patch: ProfilePatch = { [field]: value } as ProfilePatch;
			const stored = readOverrides();
			stored[kind] = { ...stored[kind], ...patch };
			writeOverrides(stored, (message) => ctx.ui.notify(`spawn: ${message}`, "warning"));
			clearOverrides();
			reload(ctx);

			ctx.ui.notify(`spawn: ${kind}.${field} = ${value} — saved to ${overridesPath()}`, "info");
		},
	});
}

/** Re-apply the persisted file onto a clean table, so an edit is visible without a reload. */
function reload(ctx: ExtensionContext): void {
	clearOverrides();
	loadOverrides(SPAWN.profiles, (message) => ctx.ui.notify(`spawn: ${message}`, "warning"));
	const count = Object.keys(effectiveProfiles()).length;
	ctx.ui.notify(`spawn: ${count} profile(s) loaded from ${OVERRIDES_FILE}`, "info");
}

async function chooseKind(ctx: ExtensionContext, kinds: string[]): Promise<string | undefined> {
	const answer = await ctx.ui.input("Which kind?", `one of: ${kinds.join(", ")}`);
	if (!answer) return undefined;
	const kind = answer.trim();
	if (!kinds.includes(kind)) {
		ctx.ui.notify(`spawn: unknown kind "${kind}" — configured kinds are: ${kinds.join(", ")}`, "warning");
		return undefined;
	}
	return kind;
}

async function chooseField(
	ctx: ExtensionContext,
	kind: string,
	profile: SpawnProfile | undefined,
): Promise<Field | undefined> {
	const current = (field: Field): string => {
		const value = profile?.[field];
		return value === undefined ? "unset" : String(value);
	};
	const picked = await ctx.ui.custom<string | null>(
		(tui: TUI, theme: Theme, _kb: unknown, done: (v: string | null) => void) =>
			createOptionPicker({
				title: `Edit ${kind}`,
				options: FIELDS.map((field) => ({
					value: field,
					label: field,
					description: current(field),
				})),
				current: undefined,
				tui,
				theme,
				done,
			}),
	);
	return (picked as Field | null) ?? undefined;
}

/** One value for one field. Tags tell the caller how to parse: pickers return the value directly. */
async function edit(
	ctx: ExtensionContext,
	kind: string,
	field: Field,
	profile: SpawnProfile | undefined,
): Promise<string | undefined> {
	if (field === "model") {
		const models: ModelChoice[] = ctx.modelRegistry
			.getAll()
			.map((m) => ({ id: m.id, provider: m.provider, cost: m.cost }));
		if (models.length === 0) {
			ctx.ui.notify("spawn: the model registry is empty; nothing to pick", "warning");
			return undefined;
		}
		const chosen = await ctx.ui.custom<string | null>(
			(tui: TUI, theme: Theme, _kb: unknown, done: (v: string | null) => void) =>
				createModelPicker({ models, kind, current: profile?.model, tui, theme, done }),
		);
		return chosen ?? undefined;
	}

	if (field === "thinking") {
		const chosen = await ctx.ui.custom<string | null>(
			(tui: TUI, theme: Theme, _kb: unknown, done: (v: string | null) => void) =>
				createOptionPicker({
					title: `Thinking level for ${kind}`,
					options: THINKING.map((t) => ({ value: t, label: t })),
					current: profile?.thinking,
					tui,
					theme,
					done,
				}),
		);
		return chosen ?? undefined;
	}

	if (field === "mode") {
		const chosen = await ctx.ui.custom<string | null>(
			(tui: TUI, theme: Theme, _kb: unknown, done: (v: string | null) => void) =>
				createOptionPicker({
					title: `Mode for ${kind}`,
					options: Object.entries(MODES).map(([mode, spec]) => ({
						value: mode,
						label: mode,
						description: spec.when,
					})),
					current: profile?.mode,
					tui,
					theme,
					done,
				}),
		);
		return chosen ?? undefined;
	}

	const answer = await ctx.ui.input(`Description for ${kind}`, profile?.description ?? "");
	return answer?.trim() || undefined;
}

/** The table as text: what applies now, its source, and any rot. */
function describe(profiles: Record<string, SpawnProfile>, found: ProfileDiagnostic[]): string {
	const lines: string[] = [];
	const stored = readOverrides();
	lines.push(
		Object.keys(stored).length > 0
			? `overrides in ${overridesPath()} apply on top of profiles.ts`
			: `profiles.ts applies; no overrides in ${OVERRIDES_FILE}`,
	);

	for (const [kind, profile] of Object.entries(profiles)) {
		const edited = kind in stored ? " *" : "";
		const bits = [
			profile.model ?? "(default model)",
			profile.thinking ? `thinking ${profile.thinking}` : "inherited thinking",
			profile.mode ? `mode ${profile.mode}` : "mode auto",
			profile.tools ? `${profile.tools.length} tools` : "tools inherited",
		];
		lines.push(`${kind}${edited}: ${bits.join(" · ")}`);
	}
	if (Object.keys(stored).length > 0) lines.push("(* = edited)");

	if (found.length > 0) {
		lines.push("", ...found.map((d) => `${d.level}: ${d.kind}: ${d.message}`));
	}
	return lines.join("\n");
}
