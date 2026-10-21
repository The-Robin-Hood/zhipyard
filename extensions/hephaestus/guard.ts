/**
 * The slave side of the wire. A worker pi in a forge-socket pane reports idle
 * and enforces the guard; everything it says goes out as mail. Nothing renders.
 */
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { HEPHAESTUS } from "./config.ts";
import { postMail } from "./wire.ts";

/** Text of an agent message: join its text blocks. */
const textOf = (message: { content: unknown }): string =>
	Array.isArray(message.content)
		? message.content
			.map((b) => (b && typeof b === "object" && "type" in b && b.type === "text" ? String((b as { text?: unknown }).text ?? "") : ""))
			.join("")
		: "";

/** Approved tool calls left over: each permit covers exactly one call. */
const permits = new Set<string>();

/** Set when a turn was blocked: that turn's closing notice is not an answer. */
let blocked = false;

export function armSlave(pi: ExtensionAPI, agent: string): void {
	pi.on("message_end", (event) => {
		if (event.message.role !== "assistant") return;
		const text = textOf(event.message).trim();
		if (!text) return;
		// a blocked turn ends with "I am stopping here" — not a result: the ask
		// mail already says what happened, and a stale notice would be read as one
		if (blocked) {
			blocked = false;
			return;
		}
		postMail(agent, "idle", { text: text.slice(0, 4000) });
	});

	pi.on("tool_call", (event) => {
		if (!HEPHAESTUS.guard.includes(event.toolName)) return;
		if (permits.has(event.toolName)) {
			// one permit, one call: the approval is spent
			permits.delete(event.toolName);
			return;
		}
		blocked = true;
		postMail(agent, "ask", {
			tool: event.toolName,
			detail: JSON.stringify(event.input).slice(0, 400),
		});
		return {
			block: true,
			reason:
				"hephaestus guard: this action needs dispatcher approval. Stop after this result, tell the dispatcher what you were trying to do, and end your turn; an approval message named `forge:allow` will let you retry.",
		};
	});

	pi.on("input", (event) => {
		const m = /^forge:allow\s+(\S+)/.exec(event.text);
		// a duplicate approval changes nothing: one permit, one call
		if (m) permits.add(m[1]);
	});
}
