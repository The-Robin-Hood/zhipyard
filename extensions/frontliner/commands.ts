/** `/frontliner-mode` — pin a prompt mode, or hand routing back to the router. */
import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import { FRONTLINER } from "./config.ts";
import { guardState, modeState } from "./state.ts";
import { isMode, MODES, type Mode } from "./prompt/modes.ts";

const AUTO = "auto";

/** `/frontliner-guard` — turn the call gates off or on for this run. */
export function registerGuardCommand(pi: ExtensionAPI): void {
	pi.registerCommand("frontliner-guard", {
		description: "Toggle the call gates (command confirmations) for this run",
		handler: async (_args, ctx: ExtensionContext) => {
			guardState.enabled = !guardState.enabled;
			ctx.ui.notify(
				guardState.enabled ? "frontliner guard on" : "frontliner guard off — calls run without asking",
				guardState.enabled ? "info" : "warning",
			);
		},
	});
}

export function registerModeCommand(pi: ExtensionAPI): void {
	pi.registerCommand("frontliner-mode", {
		description: "Pin the prompt mode (coding, writing, research, …) or return to auto",
		handler: async (args, ctx: ExtensionContext) => {
			// `-p` and RPC have no selector; the pin is settable only where it can be seen.
			if (ctx.mode !== "tui") {
				ctx.ui.notify("mode selection needs the interactive UI", "warning");
				return;
			}

			const choice = await ctx.ui.select("Frontliner mode", options(), {});
			if (choice === undefined) return;

			const pinned = choice === AUTO ? undefined : parse(choice);
			if (choice !== AUTO && pinned === undefined) return;
			modeState.pinned = pinned;
			pi.events.emit(FRONTLINER.modeEvent, {
				mode: pinned ?? modeState.current,
				pinned,
				reason: pinned ? "user pinned mode" : modeState.reason,
			});
			ctx.ui.notify(pinned ? `mode pinned: ${pinned}` : `mode auto (current ${modeState.current ?? "unset"})`, "info");
		},
	});
}

/** Pinned (or auto) first so the current choice is the one under the cursor. */
function options(): string[] {
	const ids = Object.keys(MODES) as Mode[];
	const current = modeState.pinned ?? AUTO;
	const rest = ids.filter((id) => id !== current);
	return [current === AUTO ? AUTO : `${current} — ${MODES[current].title}`, AUTO, ...rest.map(titled)].filter(
		(option, index, all) => all.indexOf(option) === index,
	);
}

function titled(mode: Mode): string {
	return `${mode} — ${MODES[mode].title}`;
}

function parse(choice: string): Mode | undefined {
	const id = choice.split(" ")[0];
	return isMode(id) ? id : undefined;
}
