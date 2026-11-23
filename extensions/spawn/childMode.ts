/**
 * The child-mode signal.
 *
 * A spawned child is a separate pi session with its own extension runtime, so frontliner's router
 * runs there from scratch — `mode: "planning"` on a profile would otherwise mean nothing. The
 * parent cannot reach into the child's memory, so the mode travels in the environment and is read
 * once at child start, where it becomes the ordinary pin the router already respects.
 *
 * Same process as the parent? Then the env var is not set and this returns undefined; the parent's
 * own pin stays authoritative.
 */

/** Set by the spawn tool on the child's process. */
export const MODE_ENV = "ZHIPYARD_CHILD_MODE";

/**
 * The mode a spawned child was started with. Read from `process.env` on purpose: pi loads a child
 * as a fresh module graph, so there is no shared state to pass instead.
 */
export function inheritedMode(): string | undefined {
	const value = process.env[MODE_ENV]?.trim();
	return value ? value : undefined;
}
