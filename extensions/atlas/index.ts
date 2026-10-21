/**
 * atlas — screen layout for the pi TUI. Wiring only; one file per concern
 * (see AGENTS.md for the map). The bar is pinned with a non-capturing overlay
 * because pi's `header` slot lives inside the scroll view. Toggle with `/zeus`.
 */

import type { ExtensionAPI, ExtensionCommandContext, ExtensionContext } from "@earendil-works/pi-coding-agent";
import { matchesKey } from "@earendil-works/pi-tui";
import { WATCHER, ATLAS } from "./config.ts";
import { refreshContext } from "./context.ts";
import { applyRecord, athenaRecord, checkUpdate, formatAthenaData, refreshMeta } from "./data.ts";
import { installAtlas, restoreDefaults } from "./layout.ts";
import { contextDigest, pickName, userMessageCount } from "./naming.ts";
import { closeWatcherPanel, watcherKey, watcherPanelOpen, mountWatcherWidget } from "./watcher.ts";
import { atlasNotify, busyStart, clearBusy, clearNoticeTimer } from "./notify.ts";
import { state } from "./state.ts";
import {
	appendThinking,
	beginThinkingRun,
	closeThinkingPanel,
	installThinkingPanel,
	setThinking,
	thinkingPanelOpen,
} from "./thinking.ts";

export default function atlas(pi: ExtensionAPI) {
	// hide reasoning in the transcript; the panel shows it instead
	pi.registerMarkdownTransformer((markdown, context) =>
		context.messageType === "assistant-thinking" && ATLAS.enabled ? "" : markdown,
	);

	pi.on("session_start", (_event, ctx) => {
		if (ctx.mode !== "tui") return;
		state.title = pi.getSessionName() ?? "";
		state.cwd = ctx.cwd;
		setModel(ctx.model);
		state.thinking = pi.getThinkingLevel();
		refreshMeta(pi, ctx.cwd);
		refreshContext(ctx, pi);
		if (ATLAS.enabled) installAtlas(ctx);
		else restoreDefaults(ctx);
		bindThinkingToggle(ctx);
		mountWatcherWidget(ctx);
		void checkUpdate();
	});

	// athena seeded the persisted record
	pi.events.on("hestia:restored", () => {
		const record = athenaRecord(pi);
		if (record) applyRecord(record);
		state.tui?.requestRender();
	});

	// athena refined (upstream rates landed) or rewrote the record
	pi.events.on("hestia:changed", (event) => {
		if ((event as { daemon?: string }).daemon !== "athena") return;
		const record = athenaRecord(pi);
		if (record) applyRecord(record);
		state.tui?.requestRender();
	});

	pi.on("session_info_changed", (event) => {
		state.title = event.name ?? "";
		state.tui?.requestRender();
	});

	// a real model switch drops the billed rates; the new model's catalog rates
	// show until athena bills again
	pi.on("model_select", (event) => {
		setModel(event.model);
		if (event.source !== "restore") state.pricing = undefined;
		state.tui?.requestRender();
	});

	pi.on("thinking_level_select", (event) => {
		state.thinking = event.level;
		state.tui?.requestRender();
	});

	// panel mirrors the current run: cleared on a new run, kept after
	pi.on("agent_start", () => {
		beginThinkingRun();
		state.tui?.requestRender();
	});

	pi.on("message_update", (event) => {
		const update = event.assistantMessageEvent;
		if (update.type === "thinking_delta") appendThinking(update.delta);
		else if (update.type === "thinking_end") setThinking(update.content);
		else return;
		state.tui?.requestRender();
	});

	// name the session once, on the first user request
	pi.on("input", (event, ctx) => {
		const text = event.text?.trim();
		if (!text || text.startsWith("/")) return;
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

	pi.on("agent_end", (_event, ctx) => {
		if (ctx.mode !== "tui") return;
		state.tui?.requestRender();
	});

	pi.on("message_end", (event, ctx) => {
		// bill in every mode: athena scans history (which excludes the message
		// still landing) and adds this request's usage to the totals
		const usage = "usage" in event.message ? event.message.usage : undefined;
		if (usage) {
			pi.events.emit("athena:bill", {
				usage,
				model: ctx.model ? { id: ctx.model.id, provider: ctx.model.provider, cost: ctx.model.cost } : undefined,
			});
			const record = athenaRecord(pi);
			if (record) applyRecord(record);
		}
		if (ctx.mode !== "tui") return;
		refreshContext(ctx, pi);
		state.tui?.requestRender();
	});

	pi.on("session_compact", (_event, ctx) => {
		// no request usage; athena rescans history so the totals include it
		pi.events.emit("athena:bill", {
			usage: undefined,
			model: ctx.model ? { id: ctx.model.id, provider: ctx.model.provider, cost: ctx.model.cost } : undefined,
		});
		const record = athenaRecord(pi);
		if (record) applyRecord(record);
		if (ctx.mode !== "tui") return;
		refreshContext(ctx, pi);
		state.tui?.requestRender();
	});

	pi.on("session_shutdown", () => {
		clearNoticeTimer();
		clearBusy();
		unbindThinkingToggle?.();
		unbindThinkingToggle = undefined;
		closeThinkingPanel();
		closeWatcherPanel();
	});

	pi.registerCommand("zeus-rename", {
		description: "Summarize this session and rename it",
		handler: async (_args: string, ctx: ExtensionCommandContext) => {
			const digest = contextDigest(ctx);
			if (!digest) {
				ctx.ui.notify("Nothing to name yet", "warning");
				return;
			}
			busyStart(ctx, "naming session");
			let name: string | undefined;
			try {
				name = await pickName(ctx, digest);
			} finally {
				clearBusy();
			}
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
			const data = athenaRecord(pi);
			if (!data) {
				ctx.ui.notify("No usage recorded yet", "warning");
				return;
			}
			ctx.ui.notify(formatAthenaData(data), "info");
		},
	});

	pi.registerCommand("zeus", {
		description: "Toggle the atlas layout (off = pi default)",
		handler: async (_args: string, ctx: ExtensionCommandContext) => {
			ATLAS.enabled = !ATLAS.enabled;
			if (ATLAS.enabled) {
				installAtlas(ctx);
				ctx.ui.notify("zeus: on", "info");
			} else {
				restoreDefaults(ctx);
				ctx.ui.notify("zeus: off (default layout)", "info");
			}
		},
	});
}

let unbindThinkingToggle: (() => void) | undefined;

function bindThinkingToggle(ctx: ExtensionContext): void {
	unbindThinkingToggle?.();
	const overlayWatcher = (): boolean => WATCHER.placement === "left" && watcherPanelOpen();
	const remountThinking = (): void => {
		closeThinkingPanel();
		installThinkingPanel(ctx);
	};
	unbindThinkingToggle = ctx.ui.onTerminalInput((data) => {
		if (!ATLAS.enabled) return undefined;
		if (matchesKey(data, "ctrl+t")) {
			if (thinkingPanelOpen()) closeThinkingPanel();
			else installThinkingPanel(ctx);
			state.tui?.requestRender();
			return { consume: true };
		}
		const watcherWas = overlayWatcher();
		if (watcherKey(ctx, data, thinkingPanelOpen())) {
			// watcher presence changed: thinking's height must follow
			if (overlayWatcher() !== watcherWas && thinkingPanelOpen()) remountThinking();
			return { consume: true };
		}
		return undefined;
	});
}

/** Model for the bottom bar; catalog rates are the pre-bill fallback. */
function setModel(model: ExtensionContext["model"]): void {
	if (!model) {
		state.model = undefined;
		return;
	}
	let name = model.name;
	if (name && name.includes(":")) name = name.split(":")[1].trim();
	state.model = {
		name: name || model.id,
		provider: model.provider,
		rates: { input: model.cost.input, output: model.cost.output, cache: model.cost.cacheRead },
	};
}
