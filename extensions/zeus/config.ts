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
	 * `openrouter/free` was the original and no longer works: it is a meta-model that picks a free
	 * target and answers with instructions instead of a title ("switch_mode\nstart_from_scratch…"),
	 * which is not empty, so the naming code accepted it. Any small plain chat model will do.
	 */
	model: "openrouter/free",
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
