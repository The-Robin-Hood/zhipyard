/**
 * spawnView — how a `spawn` result is drawn: the child's answer, then a cost line that cannot be
 * pushed off the bottom.
 *
 * pi's default renderer shows the first 10 lines of a collapsed result. Spawn's footer sits at the
 * end of the answer, so any answer of a few lines slid it out of view and the cost looked missing.
 * zeus owns cost, so zeus draws it: the answer may be truncated, the footer never is.
 *
 * This is a tool *renderer*, not the tool: `spawn` stays ignorant of zeus, and zeus draws any tool
 * whose result carries the shape it knows. A tool that is not spawn falls through to `next()`.
 */
import type { Theme } from "@earendil-works/pi-coding-agent";
import type { ToolRenderers } from "@earendil-works/pi-coding-agent";
import { Container, Text } from "@earendil-works/pi-tui";
import { spendFromResult } from "../childSpend.ts";

/** The one thing we draw. Everything else is `next()`'s. */
const TOOL = "spawn";
/** The prefix `spawn` puts on its footer's identity line. */
const MARKER = "\u2014 spawn ";

/**
 * Tool result content, flattened. Never `content[0].text` alone: a result may interleave images or
 * carry several text blocks, and dropping the rest would show a partial answer as if it were whole.
 */
function contentText(content: unknown): string {
	if (!Array.isArray(content)) return "";
	return content
		.filter((block): block is { type: "text"; text: string } => {
			const b = block as { type?: string; text?: unknown };
			return b?.type === "text" && typeof b.text === "string";
		})
		.map((block) => block.text)
		.join("\n")
		.trim();
}

function fmtTokens(n: number): string {
	if (n <= 0) return "";
	return n >= 1000 ? `${Math.round(n / 100) / 10}k` : String(n);
}

function fmtDuration(ms: number): string {
	const s = Math.round(ms / 1000);
	return s < 60 ? `${s}s` : `${Math.floor(s / 60)}m${String(s % 60).padStart(2, "0")}s`;
}

/**
 * The cost line, from the result's `details`. Returns undefined for a partial (a streaming child has
 * no settled cost yet), so the block shows only the answer while it runs.
 *
 * Two lines, matching what `spawn` appends to its text: who ran, then what it cost. They must stay
 * in step, because the renderer strips spawn's copy by matching this one — drift draws it twice.
 */
function footerLines(theme: Theme, details: unknown): { plain: string[]; styled: string } | undefined {
	const spend = spendFromResult(details);
	if (!spend) return undefined;

	const tokens = [
		fmtTokens(spend.input) && `${fmtTokens(spend.input)} in`,
		fmtTokens(spend.output) && `${fmtTokens(spend.output)} out`,
		fmtTokens(spend.cacheRead) && `${fmtTokens(spend.cacheRead)} cached`,
	].filter(Boolean);

	const parts = [`spawn ${spend.kind}`, spend.model, fmtDuration(spend.durationMs), tokens.join(" / ")];
	if (spend.blocked > 0) parts.push(`${spend.blocked} blocked`);
	const plain = [parts.filter(Boolean).join(" · "), `$${spend.cost.toFixed(4)}`];
	const styled = `${theme.fg("muted", plain[0])}\n${theme.fg("accent", plain[1])}`;
	return { plain, styled };
}

/**
 * `body` without spawn's trailing footer, or undefined when there is none to remove.
 *
 * Spawn writes a line starting `— spawn <kind>`, then a cost line. The *marker* is matched, not the
 * text: the identity line is rebuilt here from `details` and can disagree with the label the tool
 * wrote (a resolved provider id vs a shorthand), and spawn hangs the cost off the same line as its
 * token counts. Matching text drew the footer twice. `— spawn ` is spawn's own prefix and starts no
 * answer.
 */
function stripTrailing(body: string, footer: string[]): string | undefined {
	const lines = body.split("\n");
	let at = lines.length - 1;
	while (at >= 0 && lines[at].trim() === "") at--;
	// Walk back over the footer's own lines looking for its marker.
	for (let i = at; i >= 0 && i > at - footer.length - 1; i--) {
		if (lines[i].trimStart().startsWith(MARKER)) return lines.slice(0, i).join("\n").trimEnd();
	}
	return undefined;
}

export function spawnRenderer(toolName: string, next: () => ToolRenderers | undefined): ToolRenderers | undefined {
	if (toolName !== TOOL) return next();
	const inherited = next();

	return {
		// Keep whatever shell/`renderCall` the tool had — this only owns the result body.
		renderShell: inherited?.renderShell,
		renderCall: inherited?.renderCall,
		renderResult(result, options, theme) {
			const body = contentText(result.content);
			const footer = footerLines(theme, result.details);

			// The answer ships with the footer appended as text (print mode reads text only). Drop
			// that copy here so the line is drawn once, by us, where it cannot be clipped.
			const answer = footer ? (stripTrailing(body, footer.plain) ?? body) : body;

			// The footer goes FIRST. pi clips a collapsed result to its first
			// FALLBACK_PREVIEW_LINES lines, so drawing it last — the obvious choice — cut it off and
			// was exactly the bug this renderer exists to fix. On top it is always inside the clip.
			const container = new Container();
			if (footer) {
				container.addChild(new Text(footer.styled, 0, 0));
				if (answer) container.addChild(new Text("", 0, 0)); // blank line before the answer
			}
			if (answer) container.addChild(new Text(answer, 0, 0));
			return container;
		},
	};
}

