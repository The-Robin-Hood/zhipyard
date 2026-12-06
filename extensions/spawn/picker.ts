/**
 * The model picker: a scrollable list of every model the session can reach, filtered by typing.
 *
 * Session-only on purpose. `profiles.ts` stays the source of truth for a fresh process; this
 * changes the in-memory table for the life of this one, so an experiment cannot rot the file.
 *
 * Renders into the overlay's resolved width. Only the two border rules are full-width lines, so no
 * line is padded or truncated — the trap that puts `...` on every row of a Markdown-rendered panel.
 */
import type { Theme } from "@earendil-works/pi-coding-agent";
import { Key, matchesKey, type TUI, visibleWidth, wrapTextWithAnsi } from "@earendil-works/pi-tui";

/** What the picker needs to know about a model; the registry's own object is wider than this. */
export interface ModelChoice {
	id: string;
	provider: string;
	cost?: { input?: number; output?: number };
}

interface Args {
	models: ModelChoice[];
	/** The profile being edited, for the title. */
	kind: string;
	/** The model currently in effect, marked with a dot. */
	current: string | undefined;
	tui: TUI;
	theme: Theme;
	done: (picked: string | null) => void;
}

/** Rows shown at once; the list scrolls under a fixed window so the frame stays put. */
const WINDOW = 12;

export function createModelPicker({ models, kind, current, tui, theme, done }: Args) {
	let filter = "";
	let row = 0;
	let offset = 0;
	let cached: string[] | undefined;

	const refresh = (): void => {
		cached = undefined;
		tui.requestRender();
	};

	/** Case-insensitive substring over `provider/id`, so "claude" and "anthropic" both work. */
	const matches = (): ModelChoice[] => {
		const needle = filter.trim().toLowerCase();
		if (!needle) return models;
		return models.filter((m) => `${m.provider}/${m.id}`.toLowerCase().includes(needle));
	};

	/** Keep the selected row inside the window as it moves. */
	const follow = (total: number): void => {
		if (row < offset) offset = row;
		if (row >= offset + WINDOW) offset = row - WINDOW + 1;
		if (offset > Math.max(0, total - WINDOW)) offset = Math.max(0, total - WINDOW);
	};

	function handleInput(data: string): void {
		if (matchesKey(data, Key.escape)) {
			done(null);
			return;
		}
		if (matchesKey(data, Key.enter)) {
			const list = matches();
			const pick = list[row];
			if (pick) done(`${pick.provider}/${pick.id}`);
			return;
		}
		if (matchesKey(data, Key.up)) {
			row = Math.max(0, row - 1);
			follow(matches().length);
			refresh();
			return;
		}
		if (matchesKey(data, Key.down)) {
			row = Math.min(Math.max(0, matches().length - 1), row + 1);
			follow(matches().length);
			refresh();
			return;
		}
		if (matchesKey(data, Key.backspace)) {
			filter = filter.slice(0, -1);
			row = 0;
			offset = 0;
			refresh();
			return;
		}
		// Any printable character narrows the list. Keys with escape sequences are ignored so
		// arrow keys do not land in the filter as literal text.
		if (data.length === 1 && data >= " ") {
			filter += data;
			row = 0;
			offset = 0;
			refresh();
		}
	}

	/** `provider/id` with the price, so a paid model is not picked by accident. */
	function describe(model: ModelChoice): string {
		const input = model.cost?.input;
		if (input === undefined) return "";
		if (input === 0) return "free";
		return `$${input}/M in`;
	}

	function render(width: number): string[] {
		if (cached) return cached;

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

		hang(" ", `${theme.fg("accent", theme.bold(`Model for ${kind}`))} ${theme.fg("dim", "session only")}`);
		lines.push("");
		hang(" ", filter ? `${theme.fg("muted", "filter: ")}${theme.fg("text", filter)}` : theme.fg("dim", "type to filter"));

		const list = matches();
		follow(list.length);
		lines.push("");

		if (list.length === 0) {
			hang(" ", theme.fg("warning", "no model matches"));
		}

		const shown = list.slice(offset, offset + WINDOW);
		for (let i = 0; i < shown.length; i++) {
			const model = shown[i];
			const index = offset + i;
			const isRow = index === row;
			const id = `${model.provider}/${model.id}`;
			const mark = id === current ? theme.fg("success", "● ") : "  ";
			const lead = isRow ? theme.fg("accent", "> ") : "  ";
			const price = describe(model);
			const body = `${mark}${model.id}`;
			hang(
				lead,
				`${theme.fg(isRow ? "accent" : "text", body)}${price ? ` ${theme.fg("muted", price)}` : ""}`,
			);
		}

		// Scroll indicator, so a filtered list of 300 does not look like it has 12 entries.
		if (list.length > WINDOW) {
			lines.push("");
			hang(" ", theme.fg("dim", `${row + 1}/${list.length}`));
		}

		lines.push("");
		hang(" ", theme.fg("dim", "↑↓ move • type to filter • Enter pick • Esc cancel"));
		lines.push(rule);

		cached = lines;
		return lines;
	}

	return {
		render,
		invalidate: () => {
			cached = undefined;
		},
		handleInput,
	};
}

/** A plain option row: what the shared frame draws for a small, fixed list. */
export interface OptionChoice {
	value: string;
	label: string;
	description?: string;
}

interface OptionArgs {
	title: string;
	options: OptionChoice[];
	/** The value in force, marked with a dot. */
	current: string | undefined;
	tui: TUI;
	theme: Theme;
	done: (picked: string | null) => void;
}

/**
 * The same frame as the model picker, for a short list where filtering is noise: thinking levels and
 * modes. Kept separate rather than parameterised — the model list needs a filter and a price column,
 * and threading both through one component would cost more than the twelve lines it saves.
 */
export function createOptionPicker({ title, options, current, tui, theme, done }: OptionArgs) {
	let row = Math.max(0, options.findIndex((o) => o.value === current));
	let cached: string[] | undefined;

	const refresh = (): void => {
		cached = undefined;
		tui.requestRender();
	};

	function handleInput(data: string): void {
		if (matchesKey(data, Key.escape)) {
			done(null);
			return;
		}
		if (matchesKey(data, Key.up)) {
			row = Math.max(0, row - 1);
			refresh();
			return;
		}
		if (matchesKey(data, Key.down)) {
			row = Math.min(options.length - 1, row + 1);
			refresh();
			return;
		}
		if (matchesKey(data, Key.enter)) {
			const pick = options[row];
			if (pick) done(pick.value);
		}
	}

	function render(width: number): string[] {
		if (cached) return cached;

		const w = Math.max(1, width);
		const lines: string[] = [];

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
		hang(" ", theme.fg("accent", theme.bold(title)));
		lines.push("");

		for (let i = 0; i < options.length; i++) {
			const option = options[i];
			const isRow = i === row;
			const mark = option.value === current ? theme.fg("success", "● ") : "  ";
			const lead = isRow ? theme.fg("accent", "> ") : "  ";
			hang(lead, `${mark}${theme.fg(isRow ? "accent" : "text", option.label)}`);
			if (option.description) hang("     ", theme.fg("muted", option.description));
		}

		lines.push("");
		hang(" ", theme.fg("dim", "↑↓ move • Enter pick • Esc cancel"));
		lines.push(rule);

		cached = lines;
		return lines;
	}

	return {
		render,
		invalidate: () => {
			cached = undefined;
		},
		handleInput,
	};
}
