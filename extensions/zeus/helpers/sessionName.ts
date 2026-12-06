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

/** Recent user + assistant text, trimmed to the tail. Shared by `/zeus-rename` and the agent_end path. */
function contextDigest(ctx: ExtensionContext, maxChars = 2000): string {
	return tailDigest(ctx.sessionManager.getBranch(), maxChars);
}

/**
 * The same trim, over an arbitrary list. Two callers hand over different shapes: the branch holds
 * session entries (`{type, message}`), while `agent_end` hands over plain `AgentMessage`s. A message
 * is recognised by its own `role`, so both forms work and only this run's text reaches the namer.
 */
export function tailDigest(entries: readonly unknown[], maxChars = 2000): string {
	const parts: string[] = [];
	for (const raw of entries as Array<{ type?: string; role?: string; message?: { role?: string } }>) {
		// A session entry wraps a message; an AgentMessage is the message itself.
		const message = raw.type === "message" || raw.message ? raw.message : raw;
		const role = message?.role ?? raw.role;
		if (role !== "user" && role !== "assistant") continue;
		const text = messageText(message).trim();
		if (text) parts.push(text);
	}
	const joined = parts.join("\n");
	return joined.length > maxChars ? joined.slice(-maxChars) : joined;
}

/** Every message on the branch, as text plus a token estimate (chars / 4, the usual rule). */
export function conversationSize(ctx: ExtensionContext): { user: number } {
	let user = 0;
	for (const entry of ctx.sessionManager.getBranch()) {
		if (entry.type !== "message") continue;
		const role = (entry.message as { role?: string }).role;
		if (role === "user") user++;
	}
	return { user };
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
