/** Renders the Footer bar and can install BorderlessEditor to the bottom of the terminal. */
import { homedir } from "node:os";
import { CustomEditor, ExtensionUIContext, type Theme } from "@earendil-works/pi-coding-agent";
import { truncateToWidth, visibleWidth } from "@earendil-works/pi-tui";
import { state } from "../state.ts";
import { uninstallHeader } from "./header.ts";

function footerLine(theme: Theme, width: number): string[] {
	const rightAlign = (s: string | undefined, w: number): string => {
		const text = truncateToWidth(s ?? "", w);
		const pad = w - visibleWidth(text);
		return pad > 0 ? " ".repeat(pad) + text : text;
	};
	const pwd =
		homedir() && state.cwd?.startsWith(homedir())
			? `~${state.cwd.slice(homedir().length)}`
			: state.cwd;

	const cwd = state.cwd ? theme.fg("accent", pwd) : "";
	const model = state.model?.name ? theme.fg("text", state.model.name) : "";
	const thinking = state.thinking ? theme.fg("muted", `thinking:${state.thinking}`) : "";
	const frontlinerMode = state.frontlinerMode?.mode ? theme.fg("muted", `| fMode:${state.frontlinerMode.mode}`) : "";

	const rates = state.pricing ?? state.model?.rates;
	const pricing =
		rates?.input != null && rates.output != null
			? theme.fg("dim", ` $${rates.input.toFixed(2)}/M  $${rates.output.toFixed(2)}/M`)
			: "";

	const row = (left: string, ...rightParts: string[]): string => {
		const right = rightParts.filter(Boolean).join("  ");
		// Both halves must be truncated. `left` alone (a long model name, or
		// `thinking:X | fMode:Y`) overflows a narrow pane, and pi-tui throws and calls stop() on any
		// line wider than the terminal — so leaving it whole crashes the session, not the bar.
		const l = truncateToWidth(left, width);
		if (!l || !right) return truncateToWidth(l || right, width);
		return l.concat(rightAlign(right, Math.max(0, width - visibleWidth(l))));
	};

	const bottomLFooter = frontlinerMode ? `${thinking} ${frontlinerMode}` : thinking;

	return [row(model, cwd), row(bottomLFooter, pricing)];
}

class BorderlessEditor extends CustomEditor {
	override renderTopBorder(_width: number, _hiddenLineCount: number): string {
		return "";
	}

	override renderBottomBorder(_width: number, _hiddenLineCount: number): string {
		return "";
	}

	override render(width: number): string[] {
		return super.render(width).filter((line) => line !== "");
	}
}

export function installMinimalSetup(ui: ExtensionUIContext) {
	uninstallHeader(ui);
	ui.setFooter(() => ({
		render: () => [],
		invalidate() { },
	}));
	ui.setEditorComponent((tui, theme, keybindings) => new BorderlessEditor(tui, theme, keybindings));
}

export function uninstallMinimalSetup(ui: ExtensionUIContext) {
	ui.setFooter(undefined);
	ui.setEditorComponent(undefined);
}

export function installFooter(ui: ExtensionUIContext): void {
	ui.setFooter((tui, theme, _footerData) => {
		state.tui = tui;
		return {
			render: (width: number): string[] => footerLine(theme, width),
			invalidate() { },
		};
	});
}

export function uninstallFooter(ui: ExtensionUIContext): void {
	ui.setFooter(undefined);
}
