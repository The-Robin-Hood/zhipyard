/**
 * The question model, shared by the tool and the UI.
 *
 * Type-only plus two pure normalizers: no rendering, no terminal, no schema. The tool schema lives
 * in `index.ts`, the component in `ui.ts`.
 */

export interface Option {
	value: string;
	label: string;
	description?: string;
}

export interface Question {
	id: string;
	label: string;
	prompt: string;
	options: Option[];
	/** Several answers per question vs one. */
	multi: boolean;
	/** Offer the "Type something" row. */
	allowOther: boolean;
}

/**
 * One question's answer. `values` is length 1 for single-select; empty means the question was
 * skipped, which is allowed. A typed answer has exactly one `values` entry and `custom: true`.
 */
export interface Answer {
	id: string;
	values: string[];
	labels: string[];
	custom: boolean;
}

export type InqLoopOutcome =
	| { kind: "answered"; answers: Answer[] }
	| { kind: "cancelled" }
	| { kind: "unavailable"; reason: string };

/** Fill in the defaults the schema leaves optional. Index is the fallback label source. */
export function normalize(raw: {
	id?: string;
	label?: string;
	prompt: string;
	options?: Option[];
	multi?: boolean;
	allowOther?: boolean;
}[], allowOtherByDefault: boolean): Question[] {
	return raw.map((q, i) => ({
		id: q.id?.trim() || `q${i + 1}`,
		label: q.label?.trim() || `Q${i + 1}`,
		prompt: q.prompt,
		options: q.options ?? [],
		multi: q.multi === true,
		allowOther: q.allowOther ?? allowOtherByDefault,
	}));
}

/** The text the model reads back. One line per question, human labels over values. */
export function summarize(questions: Question[], answers: Answer[]): string {
	const byId = new Map(answers.map((a) => [a.id, a]));
	return questions
		.map((q) => {
			const a = byId.get(q.id);
			if (!a || a.values.length === 0) return `${q.label}: (skipped)`;
			const list = a.labels.join(", ");
			return `${q.label}: ${a.custom ? `(typed) ${list}` : list}`;
		})
		.join("\n");
}
