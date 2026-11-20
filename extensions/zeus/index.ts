import { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { zSessionCompact, zSessionInfoChanged, zSessionShutdown, zSessionStart } from "./handlers/session";
import zCmdRegister from "./commands";
import { zMessageEnd } from "./handlers/billing";
import { zModelThinkLevelSelect } from "./handlers/model";
import { zFrontlinerMode } from "./handlers/mode";
import { zOnAgentEnd, zOnInput } from "./handlers/input";
import { zThinkingEvents } from "./handlers/thinking";
import { captureHost } from "./billing.ts";

export default function zeus(pi: ExtensionAPI) {
	pi.registerFlag("minimal-zeus", { type: "boolean", default: false });
	

	pi.on("session_start", (_event, ctx) => zSessionStart(pi, ctx));
	pi.on("session_info_changed", (_event) => zSessionInfoChanged(_event));
	pi.on("session_compact", (_event, ctx) => zSessionCompact(pi, ctx));
	pi.on("session_shutdown", () => zSessionShutdown());

	// the routed upstream rides every OpenRouter stream chunk; billing reads it
	pi.on("provider_stream_event", (event) => captureHost(event));
	pi.on("message_end", (event, ctx) => zMessageEnd(pi, event, ctx));

	pi.on("input", (event, ctx) => zOnInput(pi, event, ctx));
	pi.on("agent_end", (event, ctx) => zOnAgentEnd(pi, event, ctx));

	zCmdRegister(pi);
	zModelThinkLevelSelect(pi);
	zFrontlinerMode(pi);
	zThinkingEvents(pi);
}
