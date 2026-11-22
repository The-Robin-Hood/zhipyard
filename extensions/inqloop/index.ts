/**
 * inqloop — let the model put a real form to the user: single-select, multiselect, several questions
 * at once, tabs to jump between them, and a "Type something" row on any question whose options
 * do not fit.
 *
 * A tool, not a command: the agent decides when to ask. Registered in every mode; in a mode with
 * no UI (`-p`, `json`) the call returns a plain sentence telling the model to ask in chat, which
 * is a fallback the model can act on — not an error it has to work around.
 */
import type { ExtensionAPI, ExtensionUIContext } from "@earendil-works/pi-coding-agent";
import { Text } from "@earendil-works/pi-tui";
import { Type } from "typebox";
import { INQLOOP } from "./config.ts";
import { type Answer, type InqLoopOutcome, normalize, summarize } from "./form.ts";
import { createForm } from "./ui.ts";

const OptionSchema = Type.Object({
	value: Type.String({ description: "Returned value; keep it short and machine-readable" }),
	label: Type.String({ description: "What the user sees" }),
	description: Type.Optional(Type.String({ description: "One line of context under the label" })),
});

const QuestionSchema = Type.Object({
	id: Type.String({ description: "Stable id for this question, e.g. 'scope'. Used to read the answer back" }),
	label: Type.Optional(Type.String({ description: "Short tab label, e.g. 'Scope'. Defaults to Q1, Q2" })),
	prompt: Type.String({ description: "The full question shown above the options" }),
	options: Type.Optional(Type.Array(OptionSchema, { description: "Choices. Omit to ask for free text" })),
	multi: Type.Optional(Type.Boolean({ description: "Allow several answers (Space toggles). Default false" })),
	allowOther: Type.Optional(
		Type.Boolean({ description: "Offer a 'Type something' row. Default true; pass false to force a pick" }),
	),
});

const Params = Type.Object({
	questions: Type.Array(QuestionSchema, { description: "One or more questions, shown as tabs" }),
});

interface Details {
	outcome: InqLoopOutcome["kind"];
	answers?: Answer[];
}

const text = (s: string) => [{ type: "text" as const, text: s }];

export default function inqloop(pi: ExtensionAPI): void {
	pi.registerTool({
		name: INQLOOP.name,
		label: "InqLoop",
		description:
			"Ask the user one or more questions and wait for the answers. Each question can be a single pick or a multi-select, questions stack as tabs you can jump between, and the user can always type an answer that is not in the list. Use it instead of guessing when a decision is theirs: scope, priority, which of several approaches, which files. Do not use it for yes/no — ask in prose.",
		promptSnippet: "inqloop: put a multiple-choice form to the user and block until they answer",
		promptGuidelines: [
			"Use inqloop when a choice is the user's, not yours — scope, priority, approach, which items to include — and the options are enumerable. Bundle related questions into one inqloop call rather than several.",
			"Use inqloop with cluster questions rather than guessing an ambiguous requirement; asking costs one turn, guessing wrong costs a rewrite.",
			"Set multi: true on an inqloop question when more than one answer can be true at once.",
		],
		parameters: Params,

		async execute(_toolCallId, params, _signal, _onUpdate, ctx) {
			const questions = normalize(params.questions ?? [], INQLOOP.allowOtherByDefault);

			if (questions.length === 0) return { content: text("No questions provided."), details: { outcome: "unavailable" } };
			if (questions.length > INQLOOP.maxQuestions) {
				return {
					content: text(`Too many questions (${questions.length}); ask at most ${INQLOOP.maxQuestions} at a time.`),
					details: { outcome: "unavailable" },
				};
			}
			for (const q of questions) {
				if ((q.options.length || 0) > INQLOOP.maxOptions) {
					return {
						content: text(`${q.id} has ${q.options.length} options; the limit is ${INQLOOP.maxOptions}.`),
						details: { outcome: "unavailable" },
					};
				}
			}

			if (ctx.mode !== "tui") {
				return {
					content: text(
						`Cannot show a form in ${ctx.mode} mode. Ask the user in plain prose instead, and continue once they reply.`,
					),
					details: { outcome: "unavailable" } satisfies Details,
				};
			}

			const outcome = await ctx.ui.custom<InqLoopOutcome>(
				(tui, theme, _kb, done) => createForm({ questions, tui, theme, done }),
				// `blocked` is a 1.6.0 option; the repo's installed pi-tui is 1.3.0 and does not declare it.
				// Reporting the wait lets status integrations show "blocked" instead of "running".
				{ blocked: { kind: "question", message: "waiting for an answer" } } as Parameters<
					ExtensionUIContext["custom"]
				>[1],
			);

			if (!outcome || outcome.kind === "cancelled") {
				return {
					content: text("The user dismissed the form without answering. Do not re-ask the same thing; continue with your best assumption and say what you assumed."),
					details: { outcome: "cancelled" } satisfies Details,
				};
			}
			if (outcome.kind === "unavailable") {
				return {
					content: text(outcome.reason),
					details: { outcome: "unavailable" } satisfies Details,
				};
			}

			return {
				content: text(summarize(questions, outcome.answers)),
				details: { outcome: "answered", answers: outcome.answers } satisfies Details,
			};
		},

		renderCall(args, theme) {
			const qs = (args.questions ?? []) as { label?: string; id?: string }[];
			const names = qs.map((q, i) => q.label || q.id || `Q${i + 1}`).join(", ");
			const head = theme.fg("toolTitle", theme.bold("inqloop "));
			const count = `${qs.length} question${qs.length === 1 ? "" : "s"}`;
			return new Text(`${head}${theme.fg("muted", count)}${names ? theme.fg("dim", ` (${names})`) : ""}`, 0, 0);
		},

		renderResult(result, _options, theme) {
			const details = result.details as Details | undefined;
			if (!details || details.outcome !== "answered" || !details.answers) {
				const first = result.content[0];
				const line = first?.type === "text" ? first.text : "";
				return new Text(theme.fg("warning", line), 0, 0);
			}
			const lines = details.answers.map((a) => {
				const value = a.values.length === 0 ? theme.fg("dim", "skipped") : a.labels.join(", ");
				const wrote = a.custom ? theme.fg("muted", "(typed) ") : "";
				return `${theme.fg("success", "✓ ")}${theme.fg("accent", a.id)}: ${wrote}${value}`;
			});
			return new Text(lines.length ? lines.join("\n") : theme.fg("dim", "nothing answered"), 0, 0);
		},
	});
}
