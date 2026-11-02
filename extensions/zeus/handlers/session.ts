import {
	ExtensionAPI,
	ExtensionContext,
	SessionInfoChangedEvent,
} from "@earendil-works/pi-coding-agent";
import { setModel } from "./model";
import { ZEUS } from "../config";
import { checkUpdate } from "../helpers/checkUpdate";
import { countExtensions, countSkills } from "../helpers/skillsExtns";
import { state } from "../state";
import { refreshContext } from "../helpers/context";
import { installZLayout, restoreDefaultLayout } from "../ui/layout";

export function zSessionStart(pi: ExtensionAPI, ctx: ExtensionContext) {
	if (ctx.mode !== "tui") return;
	state.title = pi.getSessionName() ?? "";
	state.cwd = ctx.cwd;
	state.thinking = pi.getThinkingLevel();
	state.skills = countSkills(pi, ctx.cwd);
	state.extensions = countExtensions(pi);
	setModel(ctx.model);
	refreshContext(ctx, pi);

	if (pi.getFlag("minimal-zeus")) ZEUS.minimal = true;
	if (ZEUS.enabled) installZLayout(ctx);
	else restoreDefaultLayout(ctx);

	void checkUpdate();
}

export function zSessionInfoChanged(event: SessionInfoChangedEvent) {
	state.title = event.name ?? "";
	state.tui?.requestRender();
}

export function zSessionCompact(pi: ExtensionAPI, ctx: ExtensionContext) {
	// pi.events.emit("athena:bill", {
	// 	usage: undefined,
	// 	model: ctx.model
	// 		? {
	// 			id: ctx.model.id,
	// 			provider: ctx.model.provider,
	// 			cost: ctx.model.cost,
	// 		}
	// 		: undefined,
	// });
	// const record = athenaRecord(pi);
	// if (record) applyRecord(record);
	// if (ctx.mode !== "tui") return;
	// refreshContext(ctx, pi);
	// state.tui?.requestRender();
}

export function zSessionShutdown() {
		// clearNoticeTimer();
		// clearBusy();
		// unbindThinkingToggle?.();
		// unbindThinkingToggle = undefined;
		// closeThinkingPanel();
}
