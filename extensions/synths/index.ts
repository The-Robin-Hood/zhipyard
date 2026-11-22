/**
 * synths — the loader for the persona specs.
 *
 * Loads and validates `specs/*.md` once per session and holds the result. This is the whole
 * extension today: dispatch, roster and escalation are not built yet, so `currentSynths()` and
 * `synthsOk()` are read by nothing. A consumer that appears later reads through them.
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
