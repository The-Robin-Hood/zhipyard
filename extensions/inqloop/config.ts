/**
 * Every switch for the inqloop tool. Nothing else holds tunables.
 *
 * The tool is always registered, in every mode. pi can load one package headless (`-p`) and
 * interactive inside the same process, so registration is not a mode decision — `inqloop` fails
 * gracefully at call time instead (see `index.ts`). Keeping the roster stable keeps the system
 * prompt stable.
 */

export const INQLOOP = {
	/**
	 * Tool name the model calls. Lowercase: provider tool names are identifiers, and a
	 * mixed-case one risks normalisation away from what the roster and guidelines spell.
	 */
	name: "inqloop",

	/** Questions per call. Above this the UI stops being a dialog and becomes a form. */
	maxQuestions: 8,
	/** Options per question, other than the "Type something" row. */
	maxOptions: 12,

	/**
	 * Offer the "Type something" row on questions that do not set `allowOther`. Per-question
	 * `allowOther: false` turns it off for that question only.
	 */
	allowOtherByDefault: true,
} as const;

/** Widget/status keys are namespaced so two extensions can never collide. */
export const KEY = {
	blocked: "inqloop",
} as const;
