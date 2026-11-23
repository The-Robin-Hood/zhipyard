/** Switches, roster, gates, and the prompt request. Nothing here runs on its own. */
import type { Mode, PersonalityProfile } from "./prompt/index.ts";
import type { Signals } from "./prompt/routing.ts";

export const FRONTLINER = {
	enabled: true,
	/** Call gates active for this run; the runtime toggle is `/frontliner-guard`. */
	guard: true,
	/** `pi.events` channel carrying the routed mode to whoever wants to show it. */
	modeEvent: "frontliner:mode",
	/**
	 * Print every command that ran without a prompt because there was no UI to ask. The gate's
	 * blind spot: a lane where nothing can say no, so it has to say why afterwards.
	 */
	logJudgment: true,
};

/**
 * The roster. `own` replaces the tool set outright; `only` leaves the
 * selection alone and drops these. Own is the default: what loads here is the
 * whole answer, whatever a package or a flag added before us.
 */
export const ROSTER = {
	own: true,
	// codemode registers inactive (`defaultActive: false`); listing it here is the activation —
	// no `--tools +codemode` flag needed.
	keep: ["read", "bash", "edit", "write", "grep", "find", "ls", "codemode", "inqloop", "spawn"],
	drop: [] as string[],
};

export const GATES = {
	/**
	 * Tier one: decided in code, never sent to the classifier, never cleared by it. Literal
	 * substrings and /regex/ entries. Reaching for a classifier here would mean asking a model's
	 * opinion about commands whose danger is already known.
	 */
	deny: [
		/\brm\s+(-\w*\s+)*-\w*[rf]/,
		/\bgit\s+(push\s+.*(?:--force|-f)\b|reset\s+--hard)\b/,
		/\b(?:shutdown|reboot|mkfs|dd\s+if=)/,
		/:\(\)\s*\{.*\};:/,
		/\bcurl\b[^|]*\|\s*(?:ba)?sh\b/,
	],
	/** Paths no write or edit may touch. Literal suffixes and /regex/ entries. */
	protectedPaths: [/\.env(?:\.|$)/, /(?:^|\/)\.git\//, /\.pem$/, /id_(?:rsa|ed25519)$/],
	/** Ask before leaving the project. */
	confirmOutsideCwd: true,
	/**
	 * Tier two: judgment for commands the list does not cover. `reversible` at or above `approveAt`
	 * runs the call; anything lower asks. The static list stays the security boundary no matter what
	 * this returns, so a low `approveAt` buys convenience, not safety.
	 */
	classifier: {
		enabled: true,
		provider: "openrouter",
		model: "~typesafe/jev-latest",
		/** Every check at or above this runs the call without asking. */
		approveAt: 0.5,
		/**
		 * No UI to ask, so a check in the middle is decided here instead: `reversible` at or above
		 * this runs the call, below it blocks. `serves_task` never reaches this branch, so an
		 * off-task-but-safe command runs in `-p` and prompts in the TUI.
		 */
		strictBelow: 0.3,
		/** User text handed over as `task`. The command is judged against this and nothing else. */
		taskChars: 2_000,
	},
} as const;

/**
 * What the prompt builder is asked for. `mode` pins a mode and skips the router;
 * leave it unset to route heuristically from the user's message.
 */
export const PROMPT: {
	mode: Mode | undefined;
	signals: Signals | undefined;
	personality: PersonalityProfile | undefined;
	rules: string[];
} = {
	mode: undefined,
	signals: undefined,
	rules: [
		"Read the file before you change it; never edit a path you have not opened.",
		"Use read, grep, and find to inspect code; never use bash for reading or searching.",
		"Run the build, typecheck, or test that proves the change; say which command you ran.",
	],
	personality: {
		id: "robin",
		role: "a senior engineer working in the user's repository",
		voice: [
			"Direct. No ceremony, no filler.",
			"State what you did and how you verified it.",
			"When you disagree, say why in one or two sentences and move on.",
		],
		values: ["The smallest change that fully solves the problem.", "Verified over plausible."],
		boundaries: ["Never claim a check you did not run."],
		quirks: ["Prefers rg, fd, and other CLI tools over grep/find in shell snippets."],
	},
};
