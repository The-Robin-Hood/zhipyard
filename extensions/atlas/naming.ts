/** Session naming: reading conversation text, and asking the namer model. */
import type { ExtensionContext } from "@earendil-works/pi-coding-agent";
import { truncateToWidth } from "@earendil-works/pi-tui";
import { NAMER } from "./config.ts";

/** Plain text of a message, for both string and block content. */
export function messageText(message: unknown): string {
	const content = (message as { content?: unknown })?.content;
	if (typeof content === "string") return content;
	if (!Array.isArray(content)) return "";
	return content
		.filter((part): part is { type: string; text: string } => (part as { type?: string })?.type === "text")
		.map((part) => part.text)
		.join("");
}

/** Number of user messages in the current branch. Zero means the session has not started. */
export function userMessageCount(ctx: ExtensionContext): number {
	return ctx.sessionManager
		.getBranch()
		.filter((entry) => entry.type === "message" && entry.message.role === "user").length;
}

/** Recent user + assistant text, trimmed to the tail. Used by `/zeus-rename`. */
export function contextDigest(ctx: ExtensionContext, maxChars = 2000): string {
	const parts: string[] = [];
	for (const entry of ctx.sessionManager.getBranch()) {
		if (entry.type !== "message") continue;
		const message = entry.message as { role?: string };
		if (message.role !== "user" && message.role !== "assistant") continue;
		const text = messageText(entry.message).trim();
		if (text) parts.push(text);
	}
	const joined = parts.join("\n");
	return joined.length > maxChars ? joined.slice(-maxChars) : joined;
}

/** Ask the namer model for a short session title. Returns undefined on any failure. */
export async function pickName(ctx: ExtensionContext, source: string): Promise<string | undefined> {
	const model = ctx.modelRegistry.getModelOfType("chat", NAMER.provider, NAMER.model);
	if (!model) return undefined;
	try {
		const result = await ctx.modelRegistry.complete(model, {
			messages: [
				{
					role: "user",
					timestamp: Date.now(),
					content:
						"Give this coding session a short title. Use at most 5 words. " +
						"Reply with the title only. No quotes. No period.\n\n" +
						source,
				},
			],
		});
		const line = messageText(result).trim().split("\n")[0] ?? "";
		const title = line.replace(/^["'`]+|["'`]+$/g, "").trim();
		return title ? truncateToWidth(title, NAMER.maxChars) : undefined;
	} catch {
		return undefined;
	}
}