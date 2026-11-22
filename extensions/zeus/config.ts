/** Switches, keys, and tunables. Nothing here renders or calls the API. */
/** Master switch plus one switch per slot. */
export const ZEUS = {
	enabled: true,
	header: true,
	footer: true,
	minimal: false,
	theme: "catppuccin-mocha",
};

export const HEADER_ROWS = 5;

/** Thinking overlay: a right-hand panel, hidden by default and toggled with Ctrl+T. */
export const THINKING = {
	width: "37%" as const,
	minTermWidth: 70,
	bottomReserve: 5, // rows kept clear for the editor and footer
	maxChars: 50_000, // buffer cap; only the tail is rendered
};

/** Widget and status keys owned by zeus. Never collide with other extensions. */
export const KEY = {
	busy: "zeus:busy",
	notice: "zeus:notice",
} as const;

/** Session namer: when a session may be named, and by what. */
/**
 * A custom entry written right after a session name. pi flushes its session file lazily, and a
 * name set from `agent_end` lands after the last append, so it would never reach disk in `-p`.
 * This entry forces the write. The data is inert; nothing reads it back.
 */
export const FLUSH_KEY = "iris-flush";

export const SESSION_NAMER = {
	provider: "openrouter",
	/**
	 * Naming models, tried in order until one answers. Free OpenRouter models are served from a
	 * shared upstream pool and return 429 under load — measured at 1-in-6 and worse in bursts — and
	 * the failure arrives as `stopReason: "error"` with empty content, not a throw. One model is
	 * therefore not enough.
	 *
	 * Ordered by measured success on the title prompt (4/4 for the first three, under load). Ranking
	 * is not stable across models — `inclusionai/ling-3.2-flash:free` answered chat fine but never
	 * produced a title, so "responds" and "responds usefully" are different tests. Re-measure before
	 * reordering.
	 */
	models: ["nvidia/nemotron-3.5-lightning:free", "liquid/lfm-3-1.7b:free", "recursive/flint-v1.0:free", "openrouter/free"],
	maxChars: 48,
	/**
	 * Naming waits for context. "hi" cannot be titled, and asking too early burns the one shot: pi
	 * names a session that has no name, and nothing renames it afterwards.
	 *
	 * `minTokens` is pi's own context estimate, so a turn that read files counts even when its
	 * prose is short. `minChars` only screens the opening message, which has no turns behind it.
	 * `forceAt` user messages is the point where the context is whatever it is and waiting longer
	 * only postpones a name the session was going to get.
	 */
	minTokens: 3_000,
	minChars: 100,
	/** User messages on the branch, not replies: this is a message counter, not a turn counter. */
	forceAt: 3,
};
