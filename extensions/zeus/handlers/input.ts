import { ExtensionAPI, ExtensionContext, InputEvent } from "@earendil-works/pi-coding-agent";
import { getUserMessageCount } from "../helpers/utils";
import { state } from "../state";
import { busyStart, clearBusy, zNotify } from "../ui/notifier";
import { generateSessionName } from "../helpers/sessionName";

export function zOnInput(pi: ExtensionAPI, event: InputEvent, ctx: ExtensionContext) {
	// if (!ui) return; // slaves: no namer call, their name comes from /dispatch
	const text = event.text?.trim();
	if (!text || text.startsWith("/")) return;
	if (state.namingInFlight || pi.getSessionName() || getUserMessageCount(ctx) > 0) {
		return;
	}
	state.namingInFlight = true;
	busyStart(ctx, "naming session");
	generateSessionName(ctx, text)
		.then(({ err, name }) => {
			state.namingInFlight = false;
			if (err) {
				ctx.ui.notify(err, "warning");
				return;
			}

			pi.setSessionName(name);
			zNotify(ctx, `Named: ${name}`);
		})
		.finally(() => {
			clearBusy();
		});
}
