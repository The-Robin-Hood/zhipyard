import { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import { state } from "../state";

export function setModel(model: ExtensionContext["model"]): void {
	if (!model) {
		state.model = undefined;
		return;
	}
	let name = model.name;
	if (name && name.includes(":")) name = name.split(":")[1].trim();
	state.model = {
		name: name || model.id,
		provider: model.provider,
		rates: { input: model.cost.input, output: model.cost.output, cache: model.cost.cacheRead },
	};
}

export function zModelThinkLevelSelect(pi: ExtensionAPI) {
	pi.on("model_select", (event) => {
		setModel(event.model);
		if (event.source !== "restore") state.pricing = undefined;
		state.tui?.requestRender();
	});

	pi.on("thinking_level_select", (event) => {
		state.thinking = event.level;
		state.tui?.requestRender();
	});
}
