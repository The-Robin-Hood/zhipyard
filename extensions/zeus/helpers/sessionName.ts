/** Session naming: reading conversation text, and asking the namer model. */
import type { ExtensionContext } from "@earendil-works/pi-coding-agent";
import { truncateToWidth } from "@earendil-works/pi-tui";
import { SESSION_NAMER } from "../config";

/** Plain text of a message, for both string and block content. */
export function messageText(message: unknown): string {
	const content = (message as { content?: unknown })?.content;
	if (typeof content === "string") return content;
	if (!Array.isArray(content)) return "";
	return content
		.filter(
			(part): part is { type: string; text: string } =>
				(part as { type?: string })?.type === "text",
		)
		.map((part) => part.text)
		.join("");
}

/** Recent user + assistant text, trimmed to the tail. Used by `/zeus-rename`. */
function contextDigest(ctx: ExtensionContext, maxChars = 2000): string {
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

/** Every message on the branch, as text plus a token estimate (chars / 4, the usual rule). */
export function conversationSize(ctx: ExtensionContext): { user: number; chars: number } {
	let user = 0;
	let chars = 0;
	for (const entry of ctx.sessionManager.getBranch()) {
		if (entry.type !== "message") continue;
		const role = (entry.message as { role?: string }).role;
		if (role !== "user" && role !== "assistant") continue;
		if (role === "user") user++;
		chars += messageText(entry.message).trim().length;
	}
	return { user, chars };
}

export async function generateSessionName(
	ctx: ExtensionContext,
	digest: string | undefined,
): Promise<{ err: string; name: string }> {
	if (!digest) {
		digest = contextDigest(ctx);
		if (!digest) {
			return { err: "Nothing to name yet", name: "" };
		}
	}

	const model = ctx.modelRegistry.getModelOfType(
		"chat",
		SESSION_NAMER.provider,
		SESSION_NAMER.model,
	);
	if (!model) return { err: "No model found", name: "" };
	try {
		const result = await ctx.modelRegistry.complete(model, {
			messages: [
				{
					role: "user",
					timestamp: Date.now(),
					content:
						"Give this coding session a short title. Use at most 5 words. " +
						"Reply with the title only. No quotes. No period.\n\n" +
						digest,
				},
			],
		});
		const line = messageText(result).trim().split("\n")[0] ?? "";
		// Answers sometimes arrive fenced or labelled ("Title: …"); both would go into the session name verbatim.
		const title = line
			.replace(/^\s*(?:title|name)\s*:\s*/i, "")
			.replace(/^(?:\*\*|__)?|(?:\*\*|__)$/g, "")
			.replace(/^["'`]+|[("'`]+$/g, "")
			.trim();

		if (!title) return { err: "Empty title", name: "" };

		return {
			name: truncateToWidth(title, SESSION_NAMER.maxChars),
			err: "",
		};
	} catch {
		return { err: "Failed to generate title", name: "" };
	}
}
