/**
 * `/spawn-profiles` — read the profile table, and change it for this session.
 *
 * Two layers, deliberately kept apart. `profiles.ts` is the source of truth for a fresh process;
 * this command edits an in-memory override so an experiment cannot rot the file. The menu says
 * "session only" everywhere, and `/spawn-profiles reset` drops every override.
 *
 * The model picker is a scrollable list of the registry's models rather than a text prompt, because
 * a model name is the one thing here that rots and the one thing you cannot type from memory.
 */
import type { ExtensionAPI, ExtensionContext, Theme } from "@earendil-works/pi-coding-agent";
import type { TUI } from "@earendil-works/pi-tui";
import {
	clearOverrides,
	effectiveProfiles,
	hasOverrides,
	overrideProfile,
	type ProfileDiagnostic,
	type SpawnProfile,
} from "./profiles.ts";
import { createModelPicker, type ModelChoice } from "./picker.ts";

export function registerProfilesCommand(pi: ExtensionAPI, diagnostics: () => ProfileDiagnostic[]): void {
	pi.registerCommand("spawn-profiles", {
		description: "Show spawn profiles and change a kind's model for this session",
		handler: async (args: string, ctx: ExtensionContext) => {
			const verb = args.trim();

			if (verb === "reset") {
				clearOverrides();
				ctx.ui.notify("spawn: session overrides cleared — profiles.ts applies again", "info");
				return;
			}

			const profiles = effectiveProfiles();
			const kinds = Object.keys(profiles);

			// No args and no TUI: print the table, as before. Print mode has no picker to show.
			if (ctx.mode !== "tui" || verb === "list") {
				ctx.ui.notify(describe(profiles, diagnostics()), "info");
				return;
			}

			// `<kind>` with no model: pick one from the registry.
			const picked = verb && kinds.includes(verb) ? verb : await chooseKind(ctx, kinds);
			if (!picked) return;

			const models: ModelChoice[] = ctx.modelRegistry
				.getAll()
				.map((m) => ({ id: m.id, provider: m.provider, cost: m.cost }));
			if (models.length === 0) {
				ctx.ui.notify("spawn: the model registry is empty; nothing to pick", "warning");
				return;
			}

			const current = profiles[picked]?.model;
			const chosen = await ctx.ui.custom<string | null>(
				(tui: TUI, theme: Theme, _kb: unknown, done: (v: string | null) => void) =>
					createModelPicker({ models, kind: picked, current, tui, theme, done }),
			);
			if (!chosen) return;

			const profile = profiles[picked] ?? { description: picked };
			overrideProfile(picked, { ...profile, model: chosen });
			ctx.ui.notify(
				`spawn: ${picked} now uses ${chosen} — this session only (${profile.model ?? "inherited"} before)`,
				"info",
			);
		},
	});
}

/** Ask which kind to edit when the command was called with no argument. */
async function chooseKind(ctx: ExtensionContext, kinds: string[]): Promise<string | undefined> {
	const list = kinds.join(", ");
	const answer = await ctx.ui.input("Which kind?", `one of: ${list}`);
	if (!answer) return undefined;
	const kind = answer.trim();
	if (!kinds.includes(kind)) {
		ctx.ui.notify(`spawn: unknown kind "${kind}" — configured kinds are: ${list}`, "warning");
		return undefined;
	}
	return kind;
}

/** The table as text: what the file says, plus this session's edits and any rot. */
function describe(profiles: Record<string, SpawnProfile>, found: ProfileDiagnostic[]): string {
	const lines: string[] = [];
	const ceiling = "session edits apply until /reload; `/spawn-profiles reset` drops them";
	lines.push(hasOverrides() ? `(edited this session) ${ceiling}` : ceiling);

	for (const [kind, profile] of Object.entries(profiles)) {
		const bits = [
			profile.model ?? "(default model)",
			profile.thinking ? `thinking ${profile.thinking}` : "inherited thinking",
			profile.mode ? `mode ${profile.mode}` : "mode auto",
			profile.tools ? `${profile.tools.length} tools` : "tools inherited",
		];
		lines.push(`${kind}: ${bits.join(" · ")}`);
	}

	if (found.length > 0) {
		lines.push("", ...found.map((d) => `${d.level}: ${d.kind}: ${d.message}`));
	}
	return lines.join("\n");
}
