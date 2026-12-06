/**
 * The interactive form: a tab bar across questions, ↑↓ to move, Enter to answer, Space to toggle,
 * a "Type something" row that swaps in a real `Editor`.
 *
 * Renders into the overlay's resolved width and never pads or truncates a line — the frame's
 * borders are the only full-width lines, and wrapping is done by `wrapTextWithAnsi` into the
 * content width directly.
 */
import type { Theme } from "@earendil-works/pi-coding-agent";
import {
	Editor,
	type EditorTheme,
	Key,
	matchesKey,
	type TUI,
	visibleWidth,
	wrapTextWithAnsi,
} from "@earendil-works/pi-tui";
import type { Answer, InqLoopOutcome, Option, Question } from "./form.ts";

/** A row in the option list; `other` is the synthetic "type your own" row. */
type Row = Option & { other?: boolean };

interface Args {
	questions: Question[];
	tui: TUI;
	theme: Theme;
	done: (outcome: InqLoopOutcome) => void;
}

const OTHER = "__other__";
const SKIP = "__skip__";

export function createForm({ questions, tui, theme, done }: Args) {
	const single = questions.length === 1;
	const submitTab = questions.length;

	let tab = 0;
	let row = 0;
	let typing = false;
	let typingFor: string | null = null;
	// Keyed on width: a resize must not reuse lines built for the old terminal, or pi-tui
	// throws on a line wider than the new width.
	let cached: { width: number; lines: string[] } | undefined;

	/** Draft answers survive tab hops; `values` in insertion order of the picks. */
	const answers = new Map<string, Answer>();

	const editorTheme: EditorTheme = {
		borderColor: (s) => theme.fg("accent", s),
		selectList: {
			selectedPrefix: (t) => theme.fg("accent", t),
			selectedText: (t) => theme.fg("accent", t),
			description: (t) => theme.fg("muted", t),
			scrollInfo: (t) => theme.fg("dim", t),
			noMatch: (t) => theme.fg("warning", t),
		},
	};
	const editor = new Editor(tui, editorTheme);
	// The form owns Enter on its own rows; while typing, the editor owns its own.
	editor.onSubmit = (text) => {
		if (!typingFor) return;
		const trimmed = text.trim();
		if (trimmed) {
			const q = questions.find((item) => item.id === typingFor);
			const prev = answers.get(typingFor);
			// Multi-select keeps what was ticked and appends the typed value; single-select replaces.
			const values = q?.multi && prev ? [...prev.values, trimmed] : [trimmed];
			const labels = q?.multi && prev ? [...prev.labels, trimmed] : [trimmed];
			setAnswer(typingFor, { id: typingFor, values, labels, custom: true });
		}
		typing = false;
		typingFor = null;
		editor.setText("");
		advance();
	};

	function refresh(): void {
		cached = undefined;
		tui.requestRender();
	}

	function question(): Question | undefined {
		return questions[tab];
	}

	function rows(): Row[] {
		const q = question();
		if (!q) return [];
		const out: Row[] = [...q.options];
		if (q.allowOther) out.push({ value: OTHER, label: "Type something…", other: true });
		// In a tabbed form the user can hop to the next tab, so a Skip row is clutter. A lone
		// question has no other way to leave it unanswered, so it always gets one.
		if (single) out.push({ value: SKIP, label: "Skip this question" });
		return out;
	}

	function setAnswer(id: string, answer: Answer): void {
		answers.set(id, answer);
	}

	function finish(): void {
		done({ kind: "answered", answers: questions.flatMap((q) => answers.get(q.id) ?? []) });
	}

	/** After a single-select answer, move on: next question, then submit. Multi waits for Enter. */
	function advance(): void {
		if (single) {
			finish();
			return;
		}
		tab = Math.min(submitTab, tab + 1);
		row = 0;
		refresh();
	}

	function toggle(q: Question, opt: Row): void {
		const prev = answers.get(q.id);
		const values = prev ? [...prev.values] : [];
		const labels = prev ? [...prev.labels] : [];
		const at = values.indexOf(opt.value);
		if (at >= 0) {
			values.splice(at, 1);
			labels.splice(at, 1);
		} else {
			values.push(opt.value);
			labels.push(opt.label);
		}
		setAnswer(q.id, { id: q.id, values, labels, custom: false });
	}

	function pick(q: Question, opt: Row): void {
		if (opt.other) {
			typing = true;
			typingFor = q.id;
			// Multi-select: the typed row is additional to the ticks, so start empty and let
			// `editor.onSubmit` merge. Single-select: the previous pick is what you'd be editing.
			editor.setText(q.multi ? "" : (answers.get(q.id)?.labels[0] ?? ""));
			refresh();
			return;
		}
		if (opt.value === SKIP) {
			answers.delete(q.id);
			advance();
			return;
		}
		if (q.multi) {
			// Enter confirms whatever is ticked and moves on; Space is the toggle. Nothing ticked
			// means the question is left unanswered, which the user is allowed to do.
			advance();
			return;
		}
		setAnswer(q.id, { id: q.id, values: [opt.value], labels: [opt.label], custom: false });
		advance();
	}

	function handleInput(data: string): void {
		if (typing) {
			if (matchesKey(data, Key.escape)) {
				typing = false;
				typingFor = null;
				editor.setText("");
				refresh();
				return;
			}
			// Enter is the editor's own submit (editor.onSubmit above); everything else goes down.
			editor.handleInput(data);
			refresh();
			return;
		}

		if (!single) {
			const forward = matchesKey(data, Key.tab) || matchesKey(data, Key.right);
			const back = matchesKey(data, Key.shift("tab")) || matchesKey(data, Key.left);
			if (forward || back) {
				tab = (tab + (forward ? 1 : -1) + submitTab + 1) % (submitTab + 1);
				row = 0;
				refresh();
				return;
			}
		}

		if (tab === submitTab) {
			if (matchesKey(data, Key.enter)) {
				finish();
				return;
			}
			if (matchesKey(data, Key.escape)) {
				done({ kind: "cancelled" });
			}
			return;
		}

		const q = question();
		if (!q) return;
		const list = rows();

		if (matchesKey(data, Key.up)) {
			row = Math.max(0, row - 1);
			refresh();
			return;
		}
		if (matchesKey(data, Key.down)) {
			row = Math.min(list.length - 1, row + 1);
			refresh();
			return;
		}
		if (matchesKey(data, Key.space) && q.multi) {
			const opt = list[row];
			if (opt && !opt.other && opt.value !== SKIP) {
				toggle(q, opt);
				refresh();
			}
			return;
		}
		if (matchesKey(data, Key.enter)) {
			const opt = list[row];
			if (opt) pick(q, opt);
			return;
		}
		if (matchesKey(data, Key.escape)) {
			done({ kind: "cancelled" });
		}
	}

	function render(width: number): string[] {
		if (cached && cached.width === width) return cached.lines;

		const w = Math.max(1, width);
		const lines: string[] = [];

		/** Indent a styled run, keeping the hang on continuation lines. */
		function hang(prefix: string, text: string): void {
			const pad = visibleWidth(prefix);
			if (pad >= w) {
				lines.push(...wrapTextWithAnsi(prefix + text, w));
				return;
			}
			const wrapped = wrapTextWithAnsi(text, w - pad);
			const rest = " ".repeat(pad);
			for (let i = 0; i < wrapped.length; i++) lines.push(`${i === 0 ? prefix : rest}${wrapped[i]}`);
		}

		const rule = theme.fg("accent", "─".repeat(w));
		lines.push(rule);

		// Tab bar — skipped for a lone question, where it would only repeat the title.
		if (!single) {
			const parts: string[] = [];
			for (let i = 0; i < questions.length; i++) {
				const q = questions[i];
				const answered = answers.get(q.id);
				const mark = answered ? (answered.values.length ? "■" : "–") : "□";
				const body = ` ${mark} ${q.label} `;
				parts.push(
					i === tab
						? theme.bg("selectedBg", theme.fg("text", body))
						: theme.fg(answered ? "success" : "muted", body),
				);
			}
			const ready = allAnswered();
			const submit = " ✓ Submit ";
			parts.push(
				tab === submitTab
					? theme.bg("selectedBg", theme.fg("text", submit))
					: theme.fg(ready ? "success" : "dim", submit),
			);
			hang(" ", parts.join(""));
			lines.push("");
		}

		const q = question();
		const list = rows();

		if (tab === submitTab) {
			hang(" ", theme.fg("accent", theme.bold("Ready to submit")));
			lines.push("");
			for (const item of questions) {
				const a = answers.get(item.id);
				const detail = !a
					? theme.fg("dim", "unanswered")
					: a.values.length === 0
						? theme.fg("dim", "skipped")
						: `${theme.fg("text", a.custom ? `(typed) ${a.labels.join(", ")}` : a.labels.join(", "))}`;
				hang("  ", `${theme.fg("muted", `${item.label}: `)}${detail}`);
			}
			lines.push("");
			const unanswered = questions.filter((item) => !answers.has(item.id)).map((item) => item.label);
			hang(
				" ",
				unanswered.length
					? theme.fg("warning", `Unanswered: ${unanswered.join(", ")} — Enter submits, they count as skipped`)
					: theme.fg("success", "Press Enter to submit"),
			);
		} else if (typing && q) {
			hang(" ", theme.fg("text", q.prompt));
			lines.push("");
			for (const line of editor.render(Math.max(1, w - 2))) lines.push(` ${line}`);
			lines.push("");
			hang(" ", theme.fg("dim", "Enter to use it • Esc to go back"));
		} else if (q) {
			hang(" ", theme.fg("text", theme.bold(q.prompt)));
			lines.push("");

			const chosen = answers.get(q.id);
			for (let i = 0; i < list.length; i++) {
				const opt = list[i];
				const isRow = i === row;
				const picked =
					!opt.other &&
					opt.value !== SKIP &&
					(chosen?.values.includes(opt.value) ?? false);

				let lead = "  ";
				if (isRow) lead = theme.fg("accent", "> ");
				const box = q.multi && !opt.other && opt.value !== SKIP ? (picked ? "[x] " : "[ ] ") : "";

				hang(
					lead,
					theme.fg(isRow || picked ? "accent" : "text", `${box}${i + 1}. ${opt.label}`),
				);
				if (opt.description) hang("     ", theme.fg("muted", opt.description));
			}

			if (chosen?.custom) {
				lines.push("");
				hang(" ", theme.fg("success", `Typed: ${chosen.labels.join(", ")}`));
			}
		}

		lines.push("");
		const help = typing
			? ""
			: [
					"↑↓ move",
					"Enter answer",
					q?.multi ? "Space toggle" : "",
					single ? "" : "Tab/←→ switch",
					"Esc cancel",
				]
					.filter(Boolean)
					.join(" • ");
		if (help) hang(" ", theme.fg("dim", help));
		lines.push(rule);

		cached = { width, lines };
		return lines;
	}

	function allAnswered(): boolean {
		return questions.every((q) => answers.has(q.id));
	}

	return {
		render,
		invalidate: () => {
			cached = undefined;
		},
		handleInput,
	};
}
