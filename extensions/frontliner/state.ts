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
