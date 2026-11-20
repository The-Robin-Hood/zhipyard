/**
 * synths — the run driver for the persona specs.
 *
 * Base structure: load + validate `specs/*.md` once per session and hold the
 * result. No tools, no UI — dispatch, roster and escalation land in later
 * steps and read through `currentSynths()`.
 */
import * as fs from "node:fs";
import { fileURLToPath } from "node:url";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { loadSynths, type SynthDiagnostic, type SynthSpec } from "./synth.ts";

let loaded: { synths: SynthSpec[]; diagnostics: SynthDiagnostic[] } = { synths: [], diagnostics: [] };

/** The session's roster plus its diagnostics; empty until session_start. */
export function currentSynths(): { synths: SynthSpec[]; diagnostics: SynthDiagnostic[] } {
	return loaded;
}

/** False once any spec carries an `error` diagnostic — dispatch must refuse. */
export function synthsOk(): boolean {
	return !loaded.diagnostics.some((d) => d.level === "error");
}

function specsDir(): string {
	return fileURLToPath(new URL("./specs", import.meta.url));
}

export default function (pi: ExtensionAPI): void {
	pi.on("session_start", () => {
		try {
			fs.accessSync(specsDir());
			loaded = loadSynths(specsDir());
		} catch {
			loaded = { synths: [], diagnostics: [{ file: specsDir(), level: "warning", message: "specs directory unavailable" }] };
		}
	});
}
