/**
 * sections.ts — prompt sections: ordering, tags, rendering, diffing.
 *
 * No imports. A prompt is a map of named sections; `preamble` is untagged and every other section is
 * wrapped in <name>…</name> so it can be replaced on its own. Order is canonical, and `layer_*`
 * sections follow the `task` they modify — which is what makes a mode switch a one-section patch
 * instead of a prompt rebuild.
 */

/**
 * Canonical render order. `layer_*` sections render immediately after the `task` they modify;
 * unknown sections render last, in insertion order.
 */
export const SECTION_ORDER = [
    "preamble",
    "personality",
    "mode",
    "task",
    "tools",
    "rules",
    "docs",
    "addendum",
    "project_context",
    "skills",
    "cwd",
] as const;

export type KnownSection = (typeof SECTION_ORDER)[number];

/** `undefined` means the section is absent. */
export type Sections = Record<string, string | undefined>;

/** `null` means "remove this section". Same shape as pi's `SystemMessage.sections` patch. */
export type SectionPatch = Record<string, string | null>;

const SECTION_NAME = /^[a-z][a-z0-9_-]*$/;

/** Sections that carry authority. Nothing outside `buildSections` may replace these. */
export const AUTHORITY_SECTIONS: readonly string[] = ["rules", "mode", "task"];

export function assertSectionName(name: string): void {
    if (!SECTION_NAME.test(name) || name === "preamble") {
        throw new Error(`Invalid section name: ${JSON.stringify(name)}`);
    }
}

/** Section order: canonical, with `layer_*` after `task`, then custom sections in insertion order. */
export function orderedEntries(sections: Sections): Array<[string, string]> {
    const out: Array<[string, string]> = [];
    const seen = new Set<string>();
    const take = (name: string): void => {
        const body = sections[name];
        if (body === undefined || seen.has(name)) return;
        seen.add(name);
        out.push([name, body]);
    };
    for (const name of SECTION_ORDER) {
        take(name);
        // A layer refines the task body, so it reads straight after it.
        if (name === "task") {
            for (const key of Object.keys(sections)) {
                if (key.startsWith("layer_")) take(key);
            }
        }
    }
    for (const [name, body] of Object.entries(sections)) {
        if (body === undefined || seen.has(name)) continue;
        assertSectionName(name);
        seen.add(name);
        out.push([name, body]);
    }
    return out;
}

/** Rebuild with keys in render order, so `Object.keys()` matches what `render` emits. */
export function canonicalize(sections: Sections): Sections {
    const out: Sections = {};
    for (const [name, body] of orderedEntries(sections)) out[name] = body;
    return out;
}

/** Render sections into one string: preamble bare, everything else tag-wrapped. */
export function render(sections: Sections): string {
    const parts: string[] = [];
    if (sections.preamble) parts.push(sections.preamble.trim());
    for (const [name, body] of orderedEntries(sections)) {
        if (name === "preamble" || body.trim().length === 0) continue;
        parts.push(`<${name}>\n${body.trim()}\n</${name}>`);
    }
    return parts.join("\n\n");
}

/**
 * Patch to send when the prompt changes. `null` removes a section; absent means "unchanged".
 * Mirrors pi's `diffSystemPromptSections`, so the return value can be assigned straight across.
 */
export function diffSections(previous: Sections, next: Sections): SectionPatch | undefined {
    const patch: SectionPatch = {};
    for (const [name, body] of Object.entries(next)) {
        if (body === undefined) continue; // handled by the removal pass below
        if (previous[name] !== body) patch[name] = body;
    }
    for (const name of Object.keys(previous)) {
        if (next[name] === undefined) patch[name] = null;
    }
    return Object.keys(patch).length > 0 ? patch : undefined;
}
