/**
 * The prompt. Built by `prompt/` (a mode-routed, sectioned prompt), then handed to
 * pi as structured options so a mode switch patches sections instead of replacing
 * the prompt.
 */
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { FRONTLINER, PROMPT } from "./config.ts";
import { modeState } from "./state.ts";
import { compose, piOptions, type Mode } from "./prompt/index.ts";

export function installPrompt(pi: ExtensionAPI): void {
	pi.on("before_agent_start", (event) => {
		const options = event.systemPromptOptions;

		const { decision, sections } = compose({
			text: event.messageType === "user" ? event.prompt : "",
			pinned: modeState.pinned ?? (PROMPT.mode as Mode | undefined),
			signals: PROMPT.signals,
			personality: PROMPT.personality,
			...piOptions({
				toolLines: selectedToolLines(options.toolSnippets ?? {}, options.selectedTools),
				// Per-tool guidance reaches pi as `toolGuidelines` (name -> bullets); `promptGuidelines`
				// is the flat field pi leaves empty for extensions to append to. Read both — dropping
				// the first silences every built-in tool's "use X for Y" rule.
				rules: [
					...PROMPT.rules,
					...toolRules(options.toolGuidelines ?? {}, options.selectedTools),
					...options.promptGuidelines,
				],
				contextFiles: options.contextFiles,
				skills: skillBlock(options.skills),
				cwd: options.cwd,
			}),
		});

		// Immutable by contract: pi diffs these against the model's current sections.
		options.customPrompt = sections.preamble;
		options.sections = Object.fromEntries(
			Object.entries(sections).filter((entry): entry is [string, string] => entry[1] !== undefined && entry[0] !== "preamble"),
		);
		options.promptGuidelines = [];

		modeState.current = decision.mode;
		modeState.reason = decision.reason;
		pi.events.emit(FRONTLINER.modeEvent, { mode: decision.mode, pinned: modeState.pinned, reason: decision.reason });
	});
}

/** `name: description` lines for the tools the model can actually call. */
function selectedToolLines(snippets: Record<string, string>, selected: string[]): string[] {
	return selected.filter((name) => snippets[name] !== undefined).map((name) => `${name}: ${snippets[name]}`);
}

/**
 * Only the guidelines of tools that are actually active; an inactive tool's rules would misdirect.
 * `toolGuidelines` is keyed by pi's whole registry, so membership has to be checked against the
 * active list rather than assumed to match it (`powershell`, for one, is not in the roster).
 */
function toolRules(guidelines: Record<string, string[]>, selected: string[]): string[] {
	const active = new Set(selected);
	return Object.entries(guidelines)
		.filter(([name]) => active.has(name))
		.flatMap(([, bullets]) => bullets);
}

/** Skills arrive as a rendered block; the builder takes one too. */
function skillBlock(skills: unknown): string | undefined {
	if (typeof skills === "string") return skills;
	if (!Array.isArray(skills) || skills.length === 0) return undefined;
	return skills
		.map((skill: { name?: string; description?: string }) => `- ${skill.name}: ${skill.description ?? ""}`)
		.join("\n");
}
