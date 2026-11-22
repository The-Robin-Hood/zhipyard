/**
 * modes.ts — the mode registry, and how a mode resolves to its prompt body.
 *
 * No imports. `MODES` is the single source of truth: the router catalogue and the router prompt are
 * derived from it, so they cannot drift. Bodies come from `prompts/` by default, from any loader you
 * inject, or from embedded strings for a single-artifact build. Leading HTML comments are stripped so
 * provenance headers never reach the model.
 */

export type Mode = "chat" | "planning" | "coding" | "tools" | "actions" | "research" | "writing";

export interface ModeSpec {
    /** Human name, for logs and the router catalogue. */
    title: string;
    /** Router positive signal: when this mode is the right answer. Behavioural, not aspirational. */
    when: string;
    /** Router negative signal: what should NOT select this mode. */
    not: string;
    /** Body file next to this module. `null` means the body is inlined below. */
    file: string | null;
    /** Inline body, used when `file` is null. */
    inline?: string;
    /** Layers this mode implies, so callers don't need to know the interaction. */
    layers?: Mode[];
    /** Tools the mode's rules assume exist. Advisory only. */
    suggests?: string[];
}

export const MODES: Record<Mode, ModeSpec> = {
    chat: {
        title: "Chat",
        when: "a question to answer, an explanation, or anything whose only deliverable is a reply",
        not: "the user wants files changed, a plan approved, sources checked, or prose produced as an artifact",
        file: null,
        inline: [
            "Answer the question. You have no task-specific mode.",
            "If the request turns out to be a task — code to change, a plan to make, sources to check, prose to",
            "produce, or a real side effect — name the mode you need in one line and ask to switch.",
        ].join("\n"),
    },
    planning: {
        title: "Planning",
        when: "the shape of the work is uncertain: several components, a migration, an irreversible step, code someone else owns, or an ambiguous request",
        not: "the change is one or two obvious steps — just do it",
        file: "prompts/planning-sys-prompt.md",
    },
    coding: {
        title: "Coding",
        when: "the deliverable is a change in a code repository",
        not: "the deliverable is prose, a plan, or an answer",
        file: "prompts/coding-sys-prompt.md",
        // Safe by default: a coding agent usually has a shell and a real filesystem, so it pays for
        // the authority layer (~1.4k) on every turn. If your coding agent only writes inside a
        // throwaway sandbox, set `layers: []` and let `signals` decide instead — that is cheaper and
        // still correct, but it makes safety the caller's responsibility.
        layers: ["actions"],
        suggests: ["read", "bash", "edit", "write"],
    },
    tools: {
        title: "Tool discipline",
        when: "the agent works through tools on a general task and no specialised mode fits",
        not: "another mode already owns the deliverable",
        file: "prompts/tools-sys-prompt.md",
    },
    actions: {
        title: "Actions",
        when: "the work has effects outside the agent's own scratch space, or it reads untrusted content and can act on it",
        not: "everything it touches is inside its own sandbox",
        file: "prompts/actions-sys-prompt.md",
    },
    research: {
        title: "Research",
        when: "the deliverable is an answer that depends on sources or on the current state of the world",
        not: "the answer is already in context, or the user supplied the material",
        file: "prompts/research-sys-prompt.md",
        suggests: ["web_search", "fetch"],
    },
    writing: {
        title: "Writing",
        when: "the deliverable is prose for a human — an answer, an explanation, or a document",
        not: "the deliverable is code, a plan, or facts still to be gathered",
        file: "prompts/writing-sys-prompt.md",
    },
};

export const DEFAULT_MODE: Mode = "chat";

export function isMode(value: string): value is Mode {
    return Object.prototype.hasOwnProperty.call(MODES, value);
}

// ---------------------------------------------------------------------------------------------
// Bodies
// ---------------------------------------------------------------------------------------------

/** Resolves a mode to its prompt body. Returns `undefined` when the body cannot be found. */
export type BodySource = (mode: Mode) => string | undefined;

/**
 * Drop leading HTML comments — provenance headers live there, and they should not reach the model.
 * Only the leading block(s) are stripped, so a body may still contain comments elsewhere.
 */
export function stripLeadingComments(text: string): string {
    return text.replace(/^(?:\s*<!--[\s\S]*?-->\s*)+/, "");
}

/** Fully embedded bodies — for one self-contained artifact with no files beside it. */
export function literalBodies(bodies: Partial<Record<Mode, string>>): BodySource {
    return (mode) => bodies[mode];
}

// pi renders sections itself (`options.sections = …` is diffed against what the model already has),
// so this module never builds a prompt string. Keeping a renderer here would be a second
// implementation of ordering that pi already owns.

/**
 * File-backed bodies. `load` is injected so this module stays import-free:
 *   const bodies = fileBodies((f) => readFileSync(new URL(f, import.meta.url), "utf8"));
 */
export function fileBodies(load: (file: string) => string): BodySource {
    const cache = new Map<Mode, string | undefined>();
    return (mode) => {
        if (cache.has(mode)) return cache.get(mode);
        const spec = MODES[mode];
        let body = spec.inline;
        if (spec.file) {
            try {
                body = stripLeadingComments(load(spec.file));
            } catch {
                throw new Error(`No prompt body for mode "${mode}": could not load ${spec.file}`);
            }
            if (body === undefined || body === null || body.trim().length === 0) {
                throw new Error(`Empty prompt body for mode "${mode}" (${spec.file})`);
            }
        }
        cache.set(mode, body);
        return body;
    };
}
