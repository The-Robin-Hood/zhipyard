/**
 * Reasoning capture. The transcript copy is hidden while zeus's chrome is on;
 * the panel shows it instead (open with the thinking toggle, ui/thinking).
 */

import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { ZEUS } from "../config.ts";
import { appendThinking, beginThinkingRun, setThinking } from "../ui/thinking.ts";
import { state } from "../state.ts";

export function zThinkingEvents(pi: ExtensionAPI): void {
	// hide reasoning in the transcript; the panel shows it instead
	pi.registerMarkdownTransformer((markdown, context) =>
		context.messageType === "assistant-thinking" && ZEUS.enabled ? "" : markdown,
	);

	// panel mirrors the current run: cleared on a new run, kept after
	pi.on("agent_start", () => {
		if (!ZEUS.enabled) return;
		beginThinkingRun();
		state.tui?.requestRender();
	});

	pi.on("message_update", (event) => {
		if (!ZEUS.enabled) return;
		const update = event.assistantMessageEvent;
		if (update.type === "thinking_delta") appendThinking(update.delta);
		else if (update.type === "thinking_end") setThinking(update.content);
		else return;
		state.tui?.requestRender();
	});

	pi.on("agent_end", (_event, ctx) => {
		if (ctx.mode !== "tui" || !ZEUS.enabled) return;
		state.tui?.requestRender();
	});
}
