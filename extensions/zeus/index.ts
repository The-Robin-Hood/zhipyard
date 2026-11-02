import { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { zSessionCompact, zSessionInfoChanged, zSessionShutdown, zSessionStart } from "./handlers/session";
import zCmdRegister from "./commands";
import { zModelThinkLevelSelect } from "./handlers/model";
import { zOnInput } from "./handlers/input";

export default function zeus(pi: ExtensionAPI) {
	pi.registerFlag("minimal-zeus", { type: "boolean", default: false });
	

	pi.on("session_start", (_event, ctx) => zSessionStart(pi, ctx));
	pi.on("session_info_changed", (_event) => zSessionInfoChanged(_event));
	pi.on("session_compact", (_event, ctx) => zSessionCompact(pi, ctx));
	pi.on("session_shutdown", () => zSessionShutdown());

	pi.on("input", (event, ctx) => zOnInput(pi,event, ctx));

	zCmdRegister(pi);
	zModelThinkLevelSelect(pi);

}
