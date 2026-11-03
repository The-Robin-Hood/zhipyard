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

/** Session namer. `openrouter/free` names the session on the first request. */
export const SESSION_NAMER = {
	provider: "openrouter",
	model: "openrouter/free",
	maxChars: 48,
};
