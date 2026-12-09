/**
 * Process memory shared between files: the pinned mode, and the last thing the user asked for.
 * Both are per-process because both are about how this run is behaving, not about the session.
 */
import type { Mode } from "./prompt/index.ts";
import { isMode } from "./prompt/modes.ts";
import { FRONTLINER } from "./config.ts";
import { inheritedMode } from "../spawn/childMode.ts";

/**
 * A spawned child is a fresh process, so it reads its mode from the environment once at start.
 * This is the same `pinned` a user sets with `/frontliner-mode` — inheritance is not a second
 * routing path, it is the existing pin pre-seeded.
 */
const seeded = inheritedMode();

export const modeState: { pinned: Mode | undefined; current: Mode | undefined; reason: string } = {
	pinned: seeded && isMode(seeded) ? seeded : undefined,
	current: undefined,
	reason: seeded && isMode(seeded) ? "inherited from the spawning parent" : "",
};

/** Call gates on for this run. Seeded from config, flipped by `/frontliner-guard`. */
export const guardState = { enabled: FRONTLINER.guard };

/**
 * What the user is doing, for the classifier to judge a command against. `reversible` asked over a
 * bare command string cannot tell `mv build.out /tmp` from a step of something much larger; the
 * digest gives it the run's intent without shipping the transcript.
 */
export const intentState: { digest: string } = { digest: "" };

/** Cap for the digest: enough to name the task, short enough to stay one line of classifier state. */
const DIGEST_MAX = 400;

/**
 * `input`, not `agent_end`: the task is known when it is asked for, and a hook that does not fire
 * (aborted run, /new mid-run) must not be what leaves the classifier guessing. A pre-seeded pin
 * makes the objective knowable from the first tool call of the run.
 */
export function captureIntent(text: string): void {
	const line = text.replace(/\s+/g, " ").trim();
	if (line) intentState.digest = line.slice(0, DIGEST_MAX);
}

/** `session_start`: the next task is not this one, so a stale digest would mislead the first check. */
export function resetIntent(): void {
	intentState.digest = "";
}

/** `session_start`: the guard is a per-session posture, so /new must not inherit "off". */
export function resetGuard(): void {
	guardState.enabled = FRONTLINER.guard;
}

/** `session_start`: a pin is a decision about this task, not the next one. */
export function resetPinned(): void {
	modeState.pinned = undefined;
	modeState.current = undefined;
	modeState.reason = "";
}
