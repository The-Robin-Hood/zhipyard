/**
 * spawn — a small dispatcher for one foreground child agent.
 *
 * Wiring only. The profile table lives in `profiles.ts`, and the persisted edits that override it
 * live in `overrides.ts`; the session and the timeout live in `tool.ts`; the child's frontliner mode
 * travels through `childMode.ts`. Validation runs once per session against the live model registry,
 * so a stale model name is reported at startup rather than discovered mid-run.
 */
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { effectiveProfiles, SPAWN, validateProfiles, type ProfileDiagnostic } from "./profiles.ts";
import { loadOverrides } from "./overrides.ts";
import { registerSpawnTool } from "./tool.ts";
import { registerProfilesCommand } from "./commands.ts";

let diagnostics: ProfileDiagnostic[] = [];

export default function (pi: ExtensionAPI): void {
	if (!SPAWN.enabled) return;

	// Before the tool: the kind enum is built from the table at registration, so a kind that only
	// exists in the overrides file has to be in the table first.
	loadOverrides(SPAWN.profiles);

	registerSpawnTool(pi);
	registerProfilesCommand(pi, () => diagnostics);

	pi.on("session_start", (_event, ctx) => {
		const known = new Set(ctx.modelRegistry.getAll().map((model) => `${model.provider}/${model.id}`));
		diagnostics = validateProfiles(effectiveProfiles(), known);

		const errors = diagnostics.filter((d) => d.level === "error");
		if (errors.length > 0 && ctx.mode === "tui") {
			ctx.ui.notify(`spawn: ${errors.map((d) => `${d.kind}: ${d.message}`).join("; ")}`, "warning");
		}
	});
}
