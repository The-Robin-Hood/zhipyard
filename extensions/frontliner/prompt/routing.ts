/**
 * routing.ts — choosing a mode.
 *
 * `route()` prefers an explicit user pin, then a deterministic keyword fallback. Every decision
 * carries a reason, so a wrong switch is debuggable rather than mysterious. `routeHeuristic` fires
 * only on unambiguous structure and returns "chat" with low confidence when unsure.
 */
import { DEFAULT_MODE, MODES, type Mode } from "./modes.ts";

export interface RouteDecision {
    mode: Mode;
    /** Extra layers, already resolved from the mode and the signals. */
    layers: Mode[];
    /** Who decided. */
    source: "pinned" | "heuristic";
    /** Why, in one line. Always present, so a bad switch is debuggable. */
    reason: string;
    /** 0–1. The heuristic's self-assessed confidence. */
    confidence: number;
}

/** Signals that escalate a mode with extra layers, whichever mode was chosen. */
export interface Signals {
    /** The work will write, send, spend, publish, delete, or otherwise leave the sandbox. */
    sideEffects?: boolean;
    /** A step is explicitly irreversible. */
    irreversible?: boolean;
    /** The agent takes pages, email, files, or other models' output as input. */
    untrustedContent?: boolean;
    /** It can write, send, or execute — not merely read and answer. */
    canAct?: boolean;
}

/**
 * Layers implied by signals. Two triggers, and they are not the same trigger:
 *
 *  - side effects outside the sandbox, or an irreversible step → authority layer.
 *  - untrusted content AND the ability to act on it → authority layer. Reading hostile input while
 *    only able to answer is already covered by the research posture; reading it while able to write
 *    is not. Requiring both keeps ~1.4k of authority text off read-only agents.
 *
 * `coding` also declares `actions` statically, so a code task touching the user's real machine gains
 * the layer without the router having to notice.
 */
export function layersForSignals(signals: Signals | undefined): Mode[] {
    if (!signals) return [];
    const absorbing = signals.sideEffects === true || signals.irreversible === true;
    const exposed = signals.untrustedContent === true && signals.canAct === true;
    return absorbing || exposed ? ["actions"] : [];
}

function resolveLayers(mode: Mode, signals: Signals | undefined): Mode[] {
    const declared = MODES[mode].layers ?? [];
    const extra = layersForSignals(signals);
    return [...new Set([...declared, ...extra])].filter((layer) => layer !== mode);
}

/**
 * Non-model fallback. Deliberately conservative: it fires only on unambiguous structure, and returns
 * "chat" with low confidence when unsure so the caller can escalate to a router model rather than
 * guessing.
 */
export function routeHeuristic(text: string, signals?: Signals): RouteDecision {
    const t = text.toLowerCase().trim();
    const has = (...needles: string[]): boolean => needles.some((needle) => t.includes(needle));

    let mode: Mode = DEFAULT_MODE;
    let reason = "no task structure detected";
    let confidence = 0.3;

    if (has("how would you", "what's the best way", "should i", "how do i", "explain", "what is", "why does")) {
        reason = "question, not a task";
        confidence = 0.5;
    } else if (has("/plan", "plan out", "make a plan", "design doc", "proposal", "approach for", "before we start")) {
        mode = "planning";
        reason = "explicit planning request";
        confidence = 0.8;
    } else if (has("write me", "draft", "article", "blog post", "email to", "rewrite", "summarise for", "summarize for", "post about")) {
        mode = "writing";
        reason = "prose deliverable named";
        confidence = 0.7;
    } else if (has("research", "find out", "look up", "compare", "latest", "current price", "who is", "when did")) {
        mode = "research";
        reason = "answer depends on sources";
        confidence = 0.65;
    } else if (has("fix", "implement", "refactor", "add a", "rename", "bug", "test", "migrate", "deprecate", ".ts", ".py", ".go", "function", "endpoint")) {
        mode = "coding";
        reason = "code change requested";
        confidence = 0.7;
    } else if (has("deploy", "install", "delete", "move the files", "send the", "charge the card", "publish")) {
        mode = "tools";
        reason = "operational action, no code deliverable";
        confidence = 0.6;
    }

    return { mode, layers: resolveLayers(mode, signals), source: "heuristic", reason, confidence };
}

export interface RouteInput {
    text: string;
    /** User pin, e.g. from `/frontliner-mode`. Wins over everything. */
    pinned?: Mode;
    signals?: Signals;
}

/**
 * Resolve a route: user pin, else heuristic. The user can always override the heuristic.
 */
export function route(input: RouteInput): RouteDecision {
    const { text, pinned, signals } = input;
    if (pinned) {
        return {
            mode: pinned,
            layers: resolveLayers(pinned, signals),
            source: "pinned",
            reason: "user pinned mode",
            confidence: 1,
        };
    }
    return routeHeuristic(text, signals);
}
