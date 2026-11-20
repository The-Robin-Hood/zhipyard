/**
 * build.ts — assemble the prompt. Top-level module: it depends on the other four, nothing depends
 * on it. Layers are added by trigger, never by default — see `layersForSignals` in ./routing.ts.
 */
import {
    AUTHORITY_SECTIONS,
    assertSectionName,
    canonicalize,
    render,
    type Sections,
} from "./sections.ts";
import { MODES, type BodySource } from "./modes.ts";
import {
    assertPersonalityIsSafe,
    mergePersonality,
    withPersonality,
    type PersonalityOverlay,
    type PersonalityProfile,
} from "./personality.ts";
import type { RouteDecision } from "./routing.ts";

/**
 * How a mode switch looks from the model's side. Kept short: this is the only instruction that lets
 * the agent talk back to the router, and a long one gets ignored.
 */
export const MODE_PROTOCOL = [
    "You are in one mode at a time. If the request belongs to a different mode — code to change, a plan",
    "to approve, sources to check, prose to write, or a real side effect — name that mode in one line and",
    "ask to switch before doing the work. Never quietly do another mode's job.",
].join("\n");

export interface BuildOptions {
    route: RouteDecision;
    bodies: BodySource;
    /** Identity line. Untagged, rendered first. */
    preamble?: string;
    /** Overrides the default `<mode>` blurb. */
    modeNote?: string;
    personality?: PersonalityProfile;
    /** Used when `personality` is absent — lets one base character cover every mode. */
    basePersonality?: PersonalityProfile;
    /** Extra flavour for this mode only. */
    personalityOverlay?: PersonalityOverlay;
    toolLines?: string[];
    rules?: string[];
    docs?: string;
    addendum?: string;
    projectContext?: Array<{ path: string; content: string }>;
    skills?: string;
    cwd?: string;
    /** Custom sections, e.g. a per-agent memory block. Rejected if the name collides with authority. */
    extraSections?: Sections;
}

export function buildSections(options: BuildOptions): Sections {
    const { route: decision, bodies } = options;
    const spec = MODES[decision.mode];

    const body = bodies(decision.mode);
    if (body === undefined || body.trim().length === 0) {
        throw new Error(`Empty prompt body for mode "${decision.mode}"`);
    }

    let personality = options.personality ?? options.basePersonality;
    if (personality && options.personalityOverlay) {
        personality = mergePersonality(personality, options.personalityOverlay);
    }
    if (personality) assertPersonalityIsSafe(personality);

    const sections: Sections = {};

    sections.preamble =
        options.preamble ?? "You are an agent running inside a harness. Inspect files, run commands, and modify code.";

    sections.mode =
        options.modeNote ??
        `Current mode: ${spec.title} (${decision.mode}). Chosen because: ${decision.reason}.\n\n${MODE_PROTOCOL}`;

    sections.task = body;

    for (const layer of decision.layers) {
        const layerBody = bodies(layer);
        if (layerBody === undefined || layerBody.trim().length === 0) {
            throw new Error(`Empty prompt body for layer "${layer}"`);
        }
        sections[`layer_${layer}`] = layerBody;
    }

    if (options.toolLines && options.toolLines.length > 0) {
        sections.tools = [...options.toolLines.map((line) => `- ${line}`), "", "Additional tools may be available."].join(
            "\n",
        );
    }

    if (options.rules && options.rules.length > 0) {
        const seen = new Set<string>();
        const unique: string[] = [];
        for (const raw of options.rules) {
            const rule = raw.trim();
            if (rule.length === 0 || seen.has(rule)) continue;
            seen.add(rule);
            unique.push(rule);
        }
        if (unique.length > 0) sections.rules = unique.map((rule) => `- ${rule}`).join("\n");
    }

    if (options.docs) sections.docs = options.docs;
    if (options.addendum) sections.addendum = options.addendum;

    if (options.projectContext && options.projectContext.length > 0) {
        sections.project_context = [
            "Project-specific instructions and guidelines:",
            ...options.projectContext.map(
                ({ path, content }) => `<project_instructions path="${path}">\n${content}\n</project_instructions>`,
            ),
        ].join("\n\n");
    }

    if (options.skills) sections.skills = options.skills;
    if (options.cwd) sections.cwd = options.cwd.replace(/\\/g, "/");

    for (const [name, content] of Object.entries(options.extraSections ?? {})) {
        if (content === undefined) continue;
        if (AUTHORITY_SECTIONS.includes(name)) {
            throw new Error(`"${name}" is an authority section; pass it as a build option instead.`);
        }
        assertSectionName(name);
        sections[name] = content;
    }

    return canonicalize(withPersonality(sections, personality));
}

/** Convenience: build and render in one call. */
export function buildSystemPrompt(options: BuildOptions): string {
    return render(buildSections(options));
}

// ---------------------------------------------------------------------------------------------
// ADAPTER — pi
//
// pi's `buildSystemPrompt` takes flat options and its own tool snippets. Structurally compatible:
// section names are deliberately the same, because pi reserves `preamble`, `tools`, `rules`, `docs`,
// `addendum`, `project_context`, `skills` and `cwd` for itself.
//
//   import { buildSystemPromptSections, diffSystemPromptSections } from "<pi>/system-prompt";
//   import { route, fileBodies, buildSections, render } from "./build.ts";
//
//   const bodies = fileBodies((f) => readFileSync(new URL(f, import.meta.url), "utf8"));
//   const decision = route({ text: userMessage, pinned: pinnedMode, signals: { sideEffects: true } });
//   const next = buildSections({ route: decision, bodies, personality: ROBIN, cwd, toolLines, rules });
//
//   // Mid-conversation switch: send the patch, don't replace the prompt.
//   const patch = diffSections(previousSections, next);
//
// `routeHeuristic` fires only on unambiguous structure; `pinned` is the escape hatch the user
// always has.
// ---------------------------------------------------------------------------------------------
