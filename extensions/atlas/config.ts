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

/** Watcher panel: a read-only view of the tmux agent watcher, toggled with Ctrl+F. */
export const WATCHER: {
	enabled: boolean;
	/** Dedicated tmux socket — every session on it belongs to the watcher. */
	socket: string;
	/** "left" = non-capturing overlay; "below" = widget under the editor. */
	placement: "left" | "below";
	/* Overlay geometry mirrors thinking: THINKING.width alone, 50% of a split with it. */
	/** Column cap and height for the below-editor widget. */
	maxCols: number;
	belowRows: number;
	/** Percent of the terminal height: feed fills it, dashboard caps at it, and
	 *  thinking reserves exactly this much of the column whenever the watcher shows. */
	heightPct: number;
	/** Refresh cadence for roster/feed while the panel is open; no timer when closed. */
	pollMs: number;
	/** capture-pane history depth per agent feed. */
	feedLines: number;
	/** Hide the panel below this terminal width. */
	minTermWidth: number;
} = {
	enabled: true,
	socket: "zeus",
	placement: "left",
	maxCols: 60,
	belowRows: 12,
	heightPct: 37,
	pollMs: 750,
	feedLines: 300,
	minTermWidth: 100,
};

/** Widget and status keys owned by atlas. Never collide with other extensions. */
export const KEY = {
	aboveEditor: "atlas:above",
	belowEditor: "atlas:below",
	status: "atlas:status",
	busy: "atlas:busy",
	notice: "atlas:notice",
	watcher: "atlas:watcher",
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
