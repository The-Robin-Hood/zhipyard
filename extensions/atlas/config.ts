/** Switches, keys, and tunables. Nothing here renders or calls the API. */

/** Every visual slot atlas can own. */
export type Slot = "header" | "aboveEditor" | "belowEditor" | "editor" | "footer" | "status";

/** Master switch plus one switch per slot. */
export const ATLAS: { enabled: boolean } & Record<Slot, boolean> = {
	enabled: true,
	header: true, // the bar: a non-capturing overlay pinned to the top of the terminal
	aboveEditor: false,
	belowEditor: false,
	editor: false,
	footer: true,
	status: false,
};

/** Thinking overlay: a right-hand panel, hidden by default and toggled with Ctrl+T. */
export const THINKING: {
	width: `${number}%`;
	minTermWidth: number;
	bottomReserve: number;
	maxChars: number;
} = {
	width: "37%",
	minTermWidth: 70,
	bottomReserve: 5, // rows kept clear for the editor and footer
	maxChars: 50_000, // buffer cap; only the tail is rendered
};

/** Widget and status keys owned by atlas. Never collide with other extensions. */
export const KEY = {
	aboveEditor: "atlas:above",
	belowEditor: "atlas:below",
	status: "atlas:status",
	busy: "atlas:busy",
	notice: "atlas:notice",
} as const;

/** Custom notification. The position is not decided yet: change `position` only. */
export const NOTIFY = {
	position: "aboveEditor" as "aboveEditor" | "belowEditor",
	durationMs: 3000,
};

/** Session namer. `openrouter/free` names the session on the first request. */
export const NAMER = {
	provider: "openrouter",
	model: "openrouter/free",
	maxChars: 48,
};
