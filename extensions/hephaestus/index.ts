/**
 * hephaestus, the forge: worker specs + the implement→review runner, and the
 * bus that lets one pi session (the dispatcher) drive many pi panes (workers)
 * on the forge tmux socket. The session's role is decided by where it runs:
 * inside a forge-socket pane = worker (guard + mail reporter); anywhere else =
 * dispatcher (forge tools + event waiters + the human's /halt and /allow).
 */
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { armSlave } from "./guard.ts";
import { registerDispatcher } from "./control.ts";
import { registerForgeTools } from "./tools.ts";
import { selfName } from "./bus.ts";
import { isSlave } from "./wire.ts";

export default function (pi: ExtensionAPI): void {
	if (isSlave()) {
		const agent = selfName() || "unnamed";
		armSlave(pi, agent);
		return;
	}
	registerForgeTools(pi);
	registerDispatcher(pi);
}
