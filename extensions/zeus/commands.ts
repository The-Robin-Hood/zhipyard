import { ExtensionAPI, ExtensionCommandContext } from "@earendil-works/pi-coding-agent";
import { ZEUS } from "./config";
import { installZLayout, restoreDefaultLayout } from "./ui/layout";
import { generateSessionName } from "./helpers/sessionName";
import { busyStart, clearBusy, zNotify } from "./ui/notifier";
import { readBill } from "./store";
import { formatZeusData } from "./ui/data";

export default function zCmdRegister(pi: ExtensionAPI) {
	pi.registerCommand("zeus-view", {
		description: "Toggle the zeus layout (off = pi default)",
		handler: async (_args: string, ctx: ExtensionCommandContext) => {
			ZEUS.enabled = !ZEUS.enabled;
			if (ZEUS.enabled) {
				installZLayout(pi, ctx);
				ctx.ui.notify("zeus: on", "info");
			} else {
				restoreDefaultLayout(ctx);
				ctx.ui.notify("zeus: off (default layout)", "info");
			}
		},
	});

	pi.registerCommand("zeus-rename", {
		description: "Summarize this session and rename it",
		handler: async (_args: string, ctx: ExtensionCommandContext) => {
			busyStart(ctx, "naming session");
			let { err, name } = await generateSessionName(ctx, undefined);
			clearBusy();
			if (err) {
				ctx.ui.notify(err, "warning");
				return;
			}
			pi.setSessionName(name);
			zNotify(ctx, `Renamed: ${name}`);
		},
	});

	pi.registerCommand("zeus-session", {
		description: "Show persisted usage for the last request",
		handler: async (_args: string, ctx: ExtensionCommandContext) => {
			const data = readBill();
			if (!data) {
				ctx.ui.notify("No usage recorded yet", "warning");
				return;
			}
			ctx.ui.notify(formatZeusData(data), "info");
		},
	});
}
