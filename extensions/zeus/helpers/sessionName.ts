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

/** Strip the wrappers a chat model sometimes adds ("Title: …", `**…**`, quotes). */
function cleanTitle(text: string): string {
	return (text.trim().split("\n")[0] ?? "")
		.replace(/^\s*(?:title|name)\s*:\s*/i, "")
		.replace(/^(?:\*\*|__)|(?:\*\*|__)$/g, "")
		.replace(/^["'`]+|[("'`]+$/g, "")
		.trim();
}

/**
 * Ask one model for a title. `undefined` means no usable answer — a 429, a timeout or an empty
 * reply all arrive that way (`complete` reports them as `stopReason: "error"` rather than throwing),
 * so the caller advances to the next model instead of reporting a failure it cannot describe.
 */
async function askNamer(
	ctx: ExtensionContext,
	model: Parameters<typeof ctx.modelRegistry.complete>[0],
	digest: string,
): Promise<string | undefined> {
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
		if ((result as { stopReason?: string }).stopReason === "error") return undefined;
		const title = cleanTitle(messageText(result));
		return title.length > 0 ? title : undefined;
	} catch {
		return undefined;
	}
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

	// Free models are rate-limited upstream in bursts; the first that answers wins.
	let attempted = 0;
	for (const id of SESSION_NAMER.models) {
		const model = ctx.modelRegistry.getModelOfType("chat", SESSION_NAMER.provider, id);
		if (!model) continue;
		attempted++;
		const title = await askNamer(ctx, model, digest);
		if (title) return { name: truncateToWidth(title, SESSION_NAMER.maxChars), err: "" };
	}

	if (attempted === 0) return { err: "No model found", name: "" };
	return {
		err: `Naming models busy or rate-limited (${attempted} tried); /zeus-rename retries`,
		name: "",
	};
}
