/**
 * The seam between the prompt builder and frontliner.
 *
 * `build.ts` and friends stay free of Node imports and of pi; this file is the only
 * place that knows both. `fileBodies` caches per process, which is what keeps a mode
 * switch a section patch instead of a prompt rebuild.
 */
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { buildSections, type BuildOptions } from "./build.ts";
import { fileBodies, type BodySource, type Mode } from "./modes.ts";
import type { PersonalityProfile } from "./personality.ts";
import { route, type Signals } from "./routing.ts";

export type { Mode } from "./modes.ts";
export type { PersonalityProfile } from "./personality.ts";
export type { Sections } from "./sections.ts";

const HERE = new URL("./", import.meta.url);

let cached: BodySource | undefined;

export function bodies(): BodySource {
	cached ??= fileBodies((file) => readFileSync(new URL(file, HERE), "utf8"));
	return cached;
}

export interface PromptRequest {
	text: string;
	pinned?: Mode;
	signals?: Signals;
	personality?: PersonalityProfile;
	toolLines?: string[];
	rules?: string[];
	projectContext?: BuildOptions["projectContext"];
	skills?: string;
	cwd?: string;
}

/** Route the text, then build. Returns the section map, not a string: pi diffs sections itself. */
export function compose(request: PromptRequest) {
	const decision = route({ text: request.text, pinned: request.pinned, signals: request.signals });
	const sections = buildSections({
		route: decision,
		bodies: bodies(),
		personality: request.personality,
		toolLines: request.toolLines,
		rules: request.rules,
		projectContext: request.projectContext,
		skills: request.skills,
		cwd: request.cwd,
	});
	return { decision, sections };
}

/** pi's own sections, mapped onto the builder's option names. */
export function piOptions(options: {
	toolLines?: string[];
	rules?: string[];
	contextFiles?: Array<{ path: string; content: string }>;
	skills?: string;
	cwd?: string;
}) {
	return {
		toolLines: options.toolLines,
		rules: options.rules,
		projectContext: options.contextFiles,
		skills: options.skills,
		cwd: options.cwd,
	};
}

export function sourceDir(): string {
	return fileURLToPath(HERE);
}
