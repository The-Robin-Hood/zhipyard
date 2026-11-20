/**
 * The mode frontliner routed to, for the footer.
 *
 * frontliner is a package, not a dependency: reach it through a dynamic import resolved per call,
 * so this file has no load-time edge on a sibling extension. When frontliner is not installed the
 * import throws and the footer simply has no mode. zhipyard's `pi.extensions` lists frontliner's
 * entry explicitly so this file is not itself discovered as an extension.
 */
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { state } from "../state.ts";

const EVENT = "frontliner:mode";

type ModeEvent = { mode?: string; pinned?: string; reason?: string };

/** The shared state object is the source of truth; the event exists to wake the render. */
async function poll(): Promise<void> {
	try {
		const { modeState } = await import("../../frontliner/state.ts");
		state.frontlinerMode = { mode: modeState.current, pinned: modeState.pinned, reason: modeState.reason };
	} catch {
		state.frontlinerMode = undefined;
	}
}

function apply(event: ModeEvent): void {
	state.frontlinerMode = { mode: event.mode, pinned: event.pinned, reason: event.reason ?? "" };
}

export function zFrontlinerMode(pi: ExtensionAPI): void {
	pi.events.on(EVENT, (data) => {
		apply(data as ModeEvent);
		state.tui?.requestRender();
	});

	// The footer can render before the first `before_agent_start`; poll once so a session that was
	// already routed (restore) shows its mode.
	pi.on("session_start", () => void poll());
}
