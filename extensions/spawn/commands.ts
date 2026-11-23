/**
 * `/spawn-profiles` — the reader for `profiles.ts`.
 *
 * The config file is the source of truth; this prints what it resolved to against the live model
 * registry, so a model name that rotted surfaces here instead of mid-run. Read-only on purpose: a
 * menu that rewrites a TypeScript module is a worse editor than the editor.
 */
import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import { SPAWN, type ProfileDiagnostic } from "./profiles.ts";

export function registerProfilesCommand(pi: ExtensionAPI, diagnostics: () => ProfileDiagnostic[]): void {
	pi.registerCommand("spawn-profiles", {
		description: "Show the spawn profiles and whether their models resolve",
		handler: async (_args, ctx: ExtensionContext) => {
			const lines: string[] = [`ceiling: ${SPAWN.thinkingCeiling} · timeout: ${Math.round(SPAWN.timeoutMs / 1000)}s`];

			for (const [kind, profile] of Object.entries(SPAWN.profiles)) {
				const bits = [
					profile.model ?? "(default model)",
					profile.thinking ? `thinking ${profile.thinking}` : "inherited thinking",
					profile.mode ? `mode ${profile.mode}` : "mode auto",
					profile.tools ? `${profile.tools.length} tools` : "tools inherited",
				];
				lines.push(`${kind}: ${bits.join(" · ")}`);
			}

			const found = diagnostics();
			if (found.length > 0) {
				lines.push("", ...found.map((d) => `${d.level}: ${d.kind}: ${d.message}`));
			}

			ctx.ui.notify(lines.join("\n"), found.some((d) => d.level === "error") ? "warning" : "info");
		},
	});
}
