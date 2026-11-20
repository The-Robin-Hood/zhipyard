/**
 * Process memory shared between files: the pinned mode, and the last thing the user asked for.
 * Both are per-process because both are about how this run is behaving, not about the session.
 */
import type { Mode } from "./prompt/index.ts";
import { FRONTLINER } from "./config.ts";

export const modeState: { pinned: Mode | undefined; current: Mode | undefined; reason: string } = {
	pinned: undefined,
	current: undefined,
	reason: "",
};

/** Call gates on for this run. Seeded from config, flipped by `/frontliner-guard`. */
export const guardState = { enabled: FRONTLINER.guard };

/** The user's last message, trimmed. The classifier judges a command against this and nothing else. */
let task: string | undefined;

export function setTask(text: string): void {
	const trimmed = text.trim();
	if (trimmed) task = trimmed;
}

export function lastTask(): string | undefined {
	return task;
}
