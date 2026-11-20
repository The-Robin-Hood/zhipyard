/**
 * frontliner — the tool set, the prompt, and the gates.
 *
 * Owning the roster is what makes the rest deterministic: after `session_start`,
 * the active tools are the ones in `config.ts`, whatever packages or flags did
 * before load.
 */
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { FRONTLINER, GATES } from "./config.ts";
import { gate } from "./gates.ts";
import { registerGuardCommand, registerModeCommand } from "./commands.ts";
import { installPrompt } from "./prompt.ts";
import { describeRoster, installRoster } from "./roster.ts";
import { setTask, guardState } from "./state.ts";

export default function (pi: ExtensionAPI): void {
	if (!FRONTLINER.enabled) return;

	installPrompt(pi);
	registerModeCommand(pi);
	registerGuardCommand(pi);

	pi.on("session_start", (_event, ctx) => {
		installRoster(pi, ctx);
	});

	pi.on("before_agent_start", (event) => {
		if (event.messageType === "user") setTask(event.prompt);
	});

	pi.on("tool_call", async (event, ctx) => gate(event, ctx));

	pi.registerCommand("frontliner", {
		description: "Show the active tool roster and gate config",
			handler: async (_args, ctx) => {
			const judge = GATES.classifier.enabled
				? `${GATES.classifier.provider}/${GATES.classifier.model} at ${GATES.classifier.approveAt}`
				: "off";
			const lines = [
				describeRoster(pi),
				`guard: ${guardState.enabled ? "on" : "OFF"}`,
				`gates: ${GATES.deny.length} deny, ${GATES.protectedPaths.length} protected`,
				`judge: ${judge}`,
			];
			ctx.ui.notify(lines.join("\n"), "info");
		},
	});
}
