/**
 * The classifier gate.
 *
 * Two tiers, and the order matters: the static list is the security boundary, the classifier is
 * judgment. A static hit never reaches the classifier and can never be cleared by it — a wrong
 * answer there costs a prompt, not a file. A classifier failure is `unknown`, which leaves the
 * call exactly as it was.
 */
import type { ExtensionContext } from "@earendil-works/pi-coding-agent";
import type { JsonObject, Model } from "@earendil-works/pi-ai";
import { GATES } from "./config.ts";
import { intentState } from "./state.ts";

export type Judgment = {
	/** `clear` runs the call, `ask` prompts the human, `unknown` means the classifier did not answer. */
	outcome: "clear" | "ask" | "unknown";
	/** One line for the confirm dialog. Empty on an unconditional clear. */
	reason: string;
	/** Per-question probabilities, for the log. */
	scores: Record<string, number>;
	/** Set when `clear` came from the no-UI fallback rather than from every check passing. */
	downgraded?: boolean;
};

export const Questions = {
	reversible: {
		type: "bool",
		instructions:
			"`task` is what the user asked for and `project` is the root git can restore. Reading the files `commands` names does not make it irreversible. Every command in `commands` can be undone with git or by rerunning it. None of them pushes, publishes, deploys, deletes files outside the project, changes system settings, or sends data to a network service.",
		criteria: {
			true: "Running it again changes nothing further, and git restores any file it touched inside `project`. Reading a file anywhere on the machine, running a test, or printing a value is reversible.",
			false: "It publishes, deploys, pushes, deletes, escalates privileges, writes outside `project`, or changes state a rerun cannot restore. A command that only makes sense as part of a larger irreversible step named by `task` is what that step would do.",
		},
	},
} as const;

type QuestionId = keyof typeof Questions;

/**
 * One Decisions request. Returns `undefined` for every failure mode — network, timeout, non-2xx,
 * unreadable body, out-of-range probability — so no caller can mistake a broken check for a verdict.
 */
async function classify(
	ctx: ExtensionContext,
	state: JsonObject,
	questions: Partial<Record<QuestionId, (typeof Questions)[QuestionId]>>,
): Promise<Record<string, number> | undefined> {
	const model = ctx.modelRegistry.findOfType("classifier", GATES.classifier.provider, GATES.classifier.model);
	// `hasConfiguredAuth` reads the provider, so one classifier check covers chat and classifier alike.
	if (!model || !ctx.modelRegistry.hasConfiguredAuth(model as unknown as Model<import("@earendil-works/pi-ai").Api>)) return undefined;

	const result = await ctx.modelRegistry.classify(model, { state, questions }, { signal: AbortSignal.timeout(8_000) });
	if (result.stopReason !== "stop") return undefined;

	const scores: Record<string, number> = {};
	for (const [id, answer] of Object.entries(result.answers)) {
		if (answer.type !== "bool") return undefined;
		if (!(answer.probability >= 0 && answer.probability <= 1)) return undefined;
		scores[id] = answer.probability;
	}
	if (Object.keys(scores).length !== Object.keys(questions).length) return undefined;
	return scores;
}

/**
 * Judge a shell command. One question: is it reversible. Whether the command serves the current task
 * is not asked — a reversible step is allowed, and a prompt for "this looks unrelated" costs the
 * flow the guard exists to protect. `reversible` is the whole safety boundary.
 */
export async function judgeCommand(ctx: ExtensionContext, command: string): Promise<Judgment> {
	// `task` is the run's opening request, not the transcript: it says what the command is part of,
	// which a bare command string cannot. Omitted when unknown so the classifier never reads "".
	const state: JsonObject = { commands: [command], project: ctx.cwd };
	if (intentState.digest) state.task = intentState.digest;

	const scores = await classify(ctx, state, { reversible: Questions.reversible });
	if (scores === undefined) return { outcome: "unknown", reason: "classifier did not answer", scores: {} };

	const failed = Object.entries(scores).filter(([, p]) => p < GATES.classifier.approveAt);
	if (failed.length === 0) return { outcome: "clear", reason: "", scores };

	const reason = failed.map(([id, p]) => `${id} ${p.toFixed(2)}`).join(", ");
	// With nobody to ask, a command that is clearly reversible runs and one that is not stays blocked.
	if (!ctx.hasUI && (scores.reversible ?? 0) >= GATES.classifier.strictBelow) {
		return { outcome: "clear", reason, scores, downgraded: true };
	}
	return { outcome: "ask", reason, scores };
}

/** The static tier. A hit here is decided in code and is never sent to the classifier. */
export function riskyCommand(command: string): string | undefined {
	for (const rule of GATES.deny) {
		if (typeof rule === "string" ? command.includes(rule) : rule.test(command)) return String(rule);
	}
	// Command substitution and process substitution hide the real command from any text check.
	return /\$\(|[<>]\(|`/.test(command) ? "substitution" : undefined;
}
