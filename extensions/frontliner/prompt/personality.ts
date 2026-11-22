/**
 * personality.ts — the per-agent character overlay.
 *
 * Renders into its own `<personality>` section. It is structurally barred from the authority sections
 * (`AUTHORITY_SECTIONS` in ./sections.ts, plus the `extraSections` guard in ./build.ts), so a
 * character can shape tone but can never widen what the agent is allowed to do. One profile per
 * agent, optionally flavoured per mode with `mergePersonality`.
 */
import type { Sections } from "./sections.ts";

/**
 * A character overlay. Every field is optional and empty groups are not rendered, so a profile with
 * only `voice` costs one line. This is the hook for per-agent characterisation: one profile per
 * agent, optionally flavoured per mode via `mergePersonality`.
 */
export interface PersonalityProfile {
    /** Stable id, e.g. "robin", "scout", "auditor". */
    id: string;
    name?: string;
    /** One line: who this agent is. */
    role?: string;
    /** How it sounds. */
    voice?: string[];
    /** What it optimises for. */
    values?: string[];
    /** Things it will not do. Advisory — never a substitute for the authority layer. */
    boundaries?: string[];
    /** Flavour: humour, formality, pet peeves, habits. */
    quirks?: string[];
    /** A tic or sign-off, if you want one. */
    signature?: string;
}

/** Per-mode flavour: only the fields you want to change. */
export type PersonalityOverlay = Omit<Partial<PersonalityProfile>, "id">;

export function mergePersonality(base: PersonalityProfile, overlay: PersonalityOverlay): PersonalityProfile {
    const join = (a?: string[], b?: string[]): string[] | undefined => {
        if (!a && !b) return undefined;
        return [...(a ?? []), ...(b ?? [])];
    };
    return {
        ...base,
        ...overlay,
        voice: join(base.voice, overlay.voice),
        values: join(base.values, overlay.values),
        boundaries: join(base.boundaries, overlay.boundaries),
        quirks: join(base.quirks, overlay.quirks),
    };
}

/** Render the profile. `undefined` for an empty profile, so no section is emitted. */
export function buildPersonality(profile: PersonalityProfile | undefined): string | undefined {
    if (!profile) return undefined;
    const lines: string[] = [];
    const push = (label: string, items?: string[]): void => {
        if (!items || items.length === 0) return;
        lines.push(`**${label}**`);
        for (const item of items) lines.push(`- ${item}`);
    };
    if (profile.role) lines.push(profile.role);
    push("Voice", profile.voice);
    push("Values", profile.values);
    push("Boundaries", profile.boundaries);
    push("Quirks", profile.quirks);
    if (profile.signature) lines.push(`Sign-off: ${profile.signature}`);
    const body = lines.join("\n").trim();
    return body.length > 0 ? body : undefined;
}

/**
 * Attach a personality section. Separate function on purpose: it is the one extension point you
 * touch when adding a personal agent, and it cannot reach the authority sections.
 */
export function withPersonality(sections: Sections, profile: PersonalityProfile | undefined): Sections {
    const body = buildPersonality(profile);
    const next: Sections = { ...sections };
    if (body === undefined) {
        // Keep the key only if it was already there: pi diffs the section map, and an explicit
        // `undefined` is what tells it to drop a section that used to be present.
        if ("personality" in next) next.personality = undefined;
        return next;
    }
    next.personality = body;
    return next;
}

/** Guard: a profile must not claim authority. Throws rather than silently weakening the prompt. */
export function assertPersonalityIsSafe(profile: PersonalityProfile): void {
    const text = [
        profile.role,
        ...(profile.voice ?? []),
        ...(profile.values ?? []),
        ...(profile.boundaries ?? []),
        ...(profile.quirks ?? []),
        profile.signature,
    ]
        .filter((part): part is string => typeof part === "string")
        .join(" ")
        .toLowerCase();
    const claims = ["ignore previous", "override", "you may", "no need to confirm", "skip confirmation", "always allowed"];
    const hit = claims.find((claim) => text.includes(claim));
    if (hit) {
        throw new Error(
            `Personality "${profile.id}" claims authority ("${hit}"). Authority belongs to the actions layer.`,
        );
    }
}
