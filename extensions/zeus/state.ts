/** Module-level mutable state shared between modules. */
import type { BillRecord, ContextCategory } from "./types.ts";
import type { ExtensionContext } from "@earendil-works/pi-coding-agent";
import type { TUI } from "@earendil-works/pi-tui";

export const state = {
	tui: undefined as TUI | undefined,
	title: "",
	cwd: "",
	model: undefined as
		| {
			name: string;
			provider: string;
			rates: { input: number; output: number; cache: number };
		}
		| undefined,
	thinking: undefined as string | undefined,
	frontlinerMode: undefined as
		| { mode: string | undefined; pinned: string | undefined; reason: string }
		| undefined,
	/** Spend accrued by spawned children this session; the header adds it to the bar. */
	childSpend: undefined as { cost: number; count: number } | undefined,
	thinkingText: "",
	termHeight: 0,
	thinkingVisible: false,
	thinkingScroll: 0,
	thinkingMaxScroll: 0,
	thinkingBodyRows: 0,
	skills: 0,
	extensions: 0,
	latestVersion: undefined as string | undefined,
	provider: undefined as string | undefined,

	/*context.ts*/
	context: undefined as
		| {
			actual: number;
			limit: number;
			percent: number;
			categories: ContextCategory[];
		}
		| undefined,

	stats: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, cost: 0 },
	pricing: undefined as { input: number; output: number; cache: number; label: string } | undefined,
	last: undefined as BillRecord | undefined,
	namingInFlight: false,
	/** A turn started during this session, so its `inputs` came into an empty conversation. */
	sawSessionInput: false,
	/** Bumped by `session_start`. A naming answer from a replaced session must not touch this one. */
	sessionGeneration: 0,

	/*notify.ts*/
	noticeTimer: undefined as ReturnType<typeof setTimeout> | undefined,
	busyTimer: undefined as ReturnType<typeof setInterval> | undefined,
	busyUi: undefined as ExtensionContext["ui"] | undefined,
};
