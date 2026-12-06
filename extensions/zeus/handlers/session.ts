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
import { applyRecord, clearMirror } from "../ui/data";
import { priceRequest, resetBillingSession } from "../billing";
import { readBill, readSection, restore } from "../store";
import { CHILD_SECTION, type ChildSpendRecord } from "../childSpend";
import { modelRef, onRefined } from "./billing";
import { resetChildSpend } from "./childSpend";
import { clearBusy, clearNoticeTimer } from "../ui/notifier";
import { bindThinkingToggle, beginThinkingRun, closeThinkingPanel, unbindThinkingToggle } from "../ui/thinking";

export function zSessionStart(pi: ExtensionAPI, ctx: ExtensionContext) {
	// module state survives /new, so per-session flags reset here, before any mode guard
	state.sawSessionInput = false;
	state.namingInFlight = false;
	state.sessionGeneration++;
	// a new session must not inherit the last one's routing or its accrued tool ids
	resetBillingSession();
	resetChildSpend();
	// nor the last run's reasoning: the panel is only cleared on agent_start, so without this
	// Ctrl+T in a fresh session shows the previous session's thinking
	beginThinkingRun();
	// rebuild the persisted record before anything reads it — in every mode
	restore(ctx);
	if (ctx.mode !== "tui") return;
	state.title = pi.getSessionName() ?? "";
	state.cwd = ctx.cwd;
	state.thinking = pi.getThinkingLevel();
	state.skills = countSkills(pi, ctx.cwd);
	state.extensions = countExtensions(pi);
	setModel(ctx.model);
	// module state survives /new: zero the mirror, then apply what persisted
	clearMirror();
	const bill = readBill();
	if (bill) applyRecord(bill);
	// Children's spend is its own section; cleared by clearMirror, restored here, after it.
	const childSpend = readSection<ChildSpendRecord>(CHILD_SECTION);
	if (childSpend) state.childSpend = { cost: childSpend.totalCost, count: childSpend.count };
	refreshContext(ctx, pi);

	if (pi.getFlag("minimal-zeus")) ZEUS.minimal = true;
	if (ZEUS.enabled) {
		installZLayout(ctx);
		bindThinkingToggle(ctx);
	} else {
		restoreDefaultLayout(ctx);
		unbindThinkingToggle();
	}

	void checkUpdate();
}

export function zSessionInfoChanged(event: SessionInfoChangedEvent) {
	state.title = event.name ?? "";
	state.tui?.requestRender();
}

export function zSessionCompact(pi: ExtensionAPI, ctx: ExtensionContext) {
	// no request usage; billing rescans history so the totals absorb the
	// compaction call itself
	applyRecord(priceRequest(pi, ctx, undefined, modelRef(ctx), onRefined));
	if (ctx.mode !== "tui") return;
	refreshContext(ctx, pi);
	state.tui?.requestRender();
}

export function zSessionShutdown() {
	clearNoticeTimer();
	clearBusy();
	unbindThinkingToggle();
	closeThinkingPanel();
}
