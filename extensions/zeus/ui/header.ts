/** Renders the header bar and pins it to the top of the terminal. */
import type { ExtensionContext, ExtensionUIContext, Theme } from "@earendil-works/pi-coding-agent";
import { VERSION } from "@earendil-works/pi-coding-agent";
import { truncateToWidth, visibleWidth } from "@earendil-works/pi-tui";
import { CONTEXT_DASHBOARD_WIDTH, contextRows } from "../helpers/context.ts";
import { state } from "../state.ts";
import { HEADER_ROWS } from "../config.ts";
import { formatTokens, padTo } from "../helpers/utils.ts";

function headerLines(theme: Theme, width: number): string[] {
	const body = (line: string) => theme.fg("accent", line);
	const logo = [
		body(" █████████"),
		body(" ▀▀▀▀▀████"),
		body("  ") + theme.fg("success", "\uE007 ") + body("▄███▀"),
		body("  ▄███▀ ") + theme.fg("warning", "\uE22C "),
		body(" █████████"),
	];

	const logoWidth = Math.max(...logo.map(visibleWidth));
	const leftWidth = Math.max(0, width - logoWidth - CONTEXT_DASHBOARD_WIDTH - 2);
	const rightLines = contextRows(theme);

	const versionParts = [theme.fg("muted", `v${VERSION}`)];
	if (state.latestVersion) {
		versionParts.push(theme.fg("warning", ` v${state.latestVersion}`));
	}
	const version = versionParts.join(theme.fg("dim", " "));

	const meta = theme.fg("dim", ` ${state.skills} • 󰊗 ${state.extensions}`);

	const { input, output, cacheRead, cacheWrite, cost } = state.stats;
	const tokenParts = [theme.fg("dim", `󱞾 ${formatTokens(input)} • 󱞤 ${formatTokens(output)}`)];
	if (cacheRead > 0) tokenParts.push(theme.fg("dim", `󱤟 ${formatTokens(cacheRead)}`));
	if (cacheWrite > 0) tokenParts.push(theme.fg("dim", `󱘫 ${formatTokens(cacheWrite)}`));
	const tokenStats = tokenParts.join(theme.fg("dim", " • "));

	const costParts = [theme.fg("muted", ` ${cost < 1 ? cost.toFixed(5) : cost.toFixed(2)}`)];
	// Children are their own spend — named, never silently merged, so the bar explains a jump.
	const kids = state.childSpend;
	if (kids && kids.count > 0) {
		const childCost = kids.cost < 1 ? kids.cost.toFixed(5) : kids.cost.toFixed(2);
		costParts.push(theme.fg("accent", `+${kids.count} ${childCost}`));
	}
	if (state.provider) {
		costParts.push(theme.fg("dim", ` ${state.provider}`));
	}
	const costStats = costParts.join(theme.fg("dim", " • "));

	const leftLines = [
		state.title ? theme.fg("text", state.title) : "New session",
		version,
		meta,
		tokenStats,
		costStats,
	];

	const border = theme.fg("border", truncateToWidth("─".repeat(width), width));
	return [
		border,
		...Array.from({ length: HEADER_ROWS }, (_, row) => {
			const left = leftLines[row] ?? "";
			const middle = padTo(truncateToWidth(left ? ` ${left}` : "", leftWidth), leftWidth);
			const right = padTo(rightLines[row] ?? "", CONTEXT_DASHBOARD_WIDTH);
			const rowText = `${padTo(logo[row] ?? "", logoWidth)} ${middle} ${right}`;

			return truncateToWidth(rowText, width);
		}),
		border,
	];
}

let headerClose: (() => void) | undefined;

export function installHeader(ctx: ExtensionContext): void {
	ctx.ui.setHeader((_tui, _theme) => ({
		render: (_width: number): string[] => Array.from({ length: HEADER_ROWS + 2 }, () => ""),
		invalidate() { },
	}));

	void ctx.ui
		.custom<void>(
			(tui, theme, _keybindings, done) => {
				state.tui = tui;
				headerClose = () => done(undefined);
				return {
					render: (width: number): string[] => headerLines(theme, width),
					invalidate() { },
				};
			},
			{
				overlay: true,
				overlayOptions: {
					anchor: "top-left",
					offsetX: 0,
					offsetY: 0,
					width: "100%",
					nonCapturing: true,
				},
			},
		)
		.catch(() => { });
}

export function uninstallHeader(ui: ExtensionUIContext): void {
	headerClose?.();
	headerClose = undefined;
	ui.setHeader(undefined);
}
