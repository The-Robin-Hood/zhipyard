/**
 * atlas — screen layout for the pi TUI. Wiring only; one file per concern:
 *
 *   config.ts   switches, keys, and tunables
 *   brand.ts    logo and bar dimensions
 *   bar.ts      bar rendering, and pinning it to the top of the terminal
 *   layout.ts   the remaining slots, plus install/restore
 *   data.ts     skill and extension counts, and the pi update check
 *   context.ts  context dashboard, rendered inline in the bar's right column
 *   naming.ts   session naming through the namer model
 *   notify.ts   self-clearing pinned notices
 *   provider.ts upstream provider name for OpenRouter requests
 *   state.ts    shared mutable state
 *
 * The bar is pinned with a non-capturing overlay, because pi's own `header`
 * slot lives inside the scroll view and cannot be pinned. Toggle with `/zeus`.
 */

import type { ExtensionAPI, ExtensionCommandContext } from "@earendil-works/pi-coding-agent";
import { ATLAS } from "./config.ts";
import { refreshContext } from "./context.ts";
import { checkUpdate, formatAtlasData, lastAtlasData, persistUsage, refreshMeta, refreshStats, restoreAtlasData } from "./data.ts";
import { installAtlas, restoreDefaults } from "./layout.ts";
import { contextDigest, pickName, userMessageCount } from "./naming.ts";
import { clearNoticeTimer, atlasNotify } from "./notify.ts";
import { refreshPricing, registerProvider } from "./provider.ts";
import { state } from "./state.ts";

export default function atlas(pi: ExtensionAPI) {
	registerProvider(pi);
	pi.on("session_start", (_event, ctx) => {
		if (ctx.mode !== "tui") return;
		state.title = pi.getSessionName() ?? "";
		state.provider = undefined;
		refreshMeta(pi, ctx.cwd);
		refreshContext(ctx, pi);
		refreshStats(ctx);
		// Runs last: the persisted totals and rates override the fresh computation.
		restoreAtlasData(ctx);
		void refreshPricing(ctx);
		if (ATLAS.enabled) installAtlas(ctx);
		else restoreDefaults(ctx);
		void checkUpdate();
	});

	pi.on("session_info_changed", (event) => {
		state.title = event.name ?? "";
		state.tui?.requestRender();
	});

	// Name the session once, on the first user request only.
	pi.on("input", (event, ctx) => {
		const text = event.text?.trim();
		if (!text || text.startsWith("/") || event.source === "command") return;
		if (state.namingInFlight || pi.getSessionName() || userMessageCount(ctx) > 0) return;
		state.namingInFlight = true;
		void pickName(ctx, text)
			.then((name) => {
				if (name) pi.setSessionName(name);
			})
			.catch(() => {})
			.finally(() => {
				state.namingInFlight = false;
			});
	});

	// Entries land in the session file after message_end, so the stats refresh waits for agent_end.
	pi.on("agent_end", (_event, ctx) => {
		if (ctx.mode !== "tui") return;
		refreshStats(ctx);
		void refreshPricing(ctx);
		state.tui?.requestRender();
	});

	pi.on("message_end", (event, ctx) => {
		// Persist in every mode; the entry lands before the message itself does, so
		// refreshStats below (and the totals inside persistUsage) exclude it.
		refreshStats(ctx);
		persistUsage(pi, ctx, "usage" in event.message ? event.message.usage : undefined);
		if (ctx.mode !== "tui") return;
		refreshContext(ctx, pi);
		void refreshPricing(ctx);
		state.tui?.requestRender();
	});

	pi.on("session_compact", (_event, ctx) => {
		if (ctx.mode !== "tui") return;
		refreshContext(ctx, pi);
		refreshStats(ctx);
		state.tui?.requestRender();
	});

	pi.on("session_shutdown", () => clearNoticeTimer());

	pi.registerCommand("zeus-rename", {
		description: "Summarize this session and rename it",
		handler: async (_args: string, ctx: ExtensionCommandContext) => {
			const digest = contextDigest(ctx);
			if (!digest) {
				ctx.ui.notify("Nothing to name yet", "warning");
				return;
			}
			const name = await pickName(ctx, digest);
			if (!name) {
				ctx.ui.notify("Could not generate a name", "warning");
				return;
			}
			pi.setSessionName(name);
			atlasNotify(ctx, `Renamed: ${name}`);
		},
	});

	pi.registerCommand("zeus-session", {
		description: "Show persisted usage for the last request",
		handler: async (_args: string, ctx: ExtensionCommandContext) => {
			const data = lastAtlasData(ctx);
			if (!data) {
				ctx.ui.notify("No usage recorded yet", "warning");
				return;
			}
			ctx.ui.notify(formatAtlasData(data), "info");
		},
	});

	pi.registerCommand("zeus-notify", {
		description: "Test the atlas notification",
		handler: async (args: string, ctx: ExtensionCommandContext) => atlasNotify(ctx, args || "Atlas notification"),
	});

	pi.registerCommand("zeus", {
		description: "Toggle the atlas layout (off = pi default)",
		handler: async (_args: string, ctx: ExtensionCommandContext) => {
			ATLAS.enabled = !ATLAS.enabled;
			if (ATLAS.enabled) {
				installAtlas(ctx);
				ctx.ui.notify("atlas: on", "info");
			} else {
				restoreDefaults(ctx);
				ctx.ui.notify("atlas: off (default layout)", "info");
			}
		},
	});
}