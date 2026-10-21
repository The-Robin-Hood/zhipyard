/** One row of the watcher roster. `running` = the pane's command is not a shell. */
export type WatcherEntry = { name: string; dead: boolean; running: boolean };

/** One row of the context dashboard. Colors must be theme tokens, not hex. */
export type ContextCategory = {
	label: string;
	value: number;
	color: "muted" | "dim" | "success" | "accent" | "borderMuted";
};

/** Module-level mutable state shared between modules. */
import type { BillRecord } from "../athena/types.ts";
import type { ExtensionContext } from "@earendil-works/pi-coding-agent";
import type { TUI } from "@earendil-works/pi-tui";

export const state = {
	/** TUI of the mounted bar, used to request a re-render. */
	tui: undefined as TUI | undefined,
	/** Session name, or "" when unnamed. */
	title: "",
	/** Bottom bar: current working directory. */
	cwd: "",
	/** Bottom bar: the current model's name, base provider, and catalog per-M rates. */
	model: undefined as
		| { name: string; provider: string; rates: { input: number; output: number; cache: number } }
		| undefined,
	/** Bottom bar: current thinking level. */
	thinking: undefined as string | undefined,
	/** Thinking overlay: buffered reasoning for the current run. */
	thinkingText: "",
	/** Thinking overlay: last known terminal height, used to size the panel. */
	termHeight: 0,
	/** Thinking overlay: whether the panel is currently drawn (false on narrow terminals). */
	thinkingVisible: false,
	/** Thinking overlay: rows scrolled back from the newest line; 0 follows the tail. */
	thinkingScroll: 0,
	/** Thinking overlay: largest useful `thinkingScroll`, refreshed on each render. */
	thinkingMaxScroll: 0,
	/** Thinking overlay: body height of the last render, used as the page step. */
	thinkingBodyRows: 0,
	/** Loaded skill count (matches pi's startup listing). */
	skills: 0,
	/** Loaded extension count (approximate; see data.ts). */
	extensions: 0,
	/** Newer pi version from npm, when one exists. */
	latestVersion: undefined as string | undefined,
	/** Upstream provider that served the latest OpenRouter request, when known. */
	provider: undefined as string | undefined,
	/** Cached context breakdown, refreshed after each message. */
	context: undefined as
		| {
				actual: number;
				limit: number;
				percent: number;
				categories: ContextCategory[];
		  }
		| undefined,
	/** Cumulative session usage from the current branch. */
	stats: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, cost: 0 },
	/** Per-M input/output rates of the provider serving the current model, when known. */
	pricing: undefined as { input: number; output: number; cache:number,label: string } | undefined,
	/** Last persisted per-request record, restored from the session on resume/reload. */
	last: undefined as BillRecord | undefined,
	/** Guards the one-shot first-request naming. */
	namingInFlight: false,
	/** Timer that clears the notice widget. */
	noticeTimer: undefined as ReturnType<typeof setTimeout> | undefined,
	/** Timer ticking the busy spinner. */
	busyTimer: undefined as ReturnType<typeof setInterval> | undefined,
	/** UI binding that owns the busy widget. */
	busyUi: undefined as ExtensionContext["ui"] | undefined,
	/** Watcher panel state (Ctrl+F): mode and its data. */
	watcher: {
		/** closed → dashboard (roster) → feed (selected agent's screen). */
		mode: "closed" as "closed" | "dashboard" | "feed",
		/** Cursor index into the roster. */
		selected: 0,
		roster: [] as WatcherEntry[],
		/** Selected agent's captured screen (capture-pane tail, ANSI kept). */
		feed: "",
		/** Feed scroll: rows back from the newest line, and its current bound. */
		scroll: 0,
		maxScroll: 0,
		bodyRows: 0,
		visible: false,
	},
	/** Timer ticking the watcher refresh while the panel is open. */
	watcherTimer: undefined as ReturnType<typeof setInterval> | undefined,
};
