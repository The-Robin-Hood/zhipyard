/** Renders the bar and pins it to the top of the terminal. */
import type { ExtensionContext, Theme } from "@earendil-works/pi-coding-agent";
import { VERSION } from "@earendil-works/pi-coding-agent";
import { truncateToWidth, visibleWidth } from "@earendil-works/pi-tui";
import { BAR_ROWS, LOGO, RIGHT_ROWS } from "./brand.ts";
import { contextRows, formatTokens, RIGHT_WIDTH } from "./context.ts";
import { state } from "./state.ts";

const padTo = (s: string, w: number): string => s + " ".repeat(Math.max(0, w - visibleWidth(s)));

/** The top bar: logo left, title + meta middle, right column right. */
function barLines(theme: Theme, width: number): string[] {
	const logoW = Math.max(...LOGO(theme).map(visibleWidth));
	const rightLines = contextRows(theme);
	const rightW = RIGHT_WIDTH; // reserved always, so the middle never shifts
	const leftW = Math.max(0, width - logoW - rightW - 2);

	// Local aliases keep the render body identical to the single-file version.
	const latestVersion = state.latestVersion;
	const skillsCount = state.skills;
	const extensionCount = state.extensions;
	const sessionTitle = state.title;

	const version = [
		theme.fg("muted", `v${VERSION}`),
		(latestVersion ? theme.fg("warning", ` v${latestVersion}`) : ""),
	].join(theme.fg("dim", " "));

	const meta = theme.fg("dim", ` ${skillsCount} •  ${extensionCount}`);

	const { input, output, cacheRead, cacheWrite, cost } = state.stats;
	const parts = [
		theme.fg("dim", `󱞾 ${formatTokens(input)} • 󱞤 ${formatTokens(output)}`),
	];
	if (cacheRead > 0) parts.push(theme.fg("dim", `󱤟 ${formatTokens(cacheRead)}`));
	if (cacheWrite > 0) parts.push(theme.fg("dim", `󱘫 ${formatTokens(cacheWrite)}`));
	const stats = parts.join(theme.fg("dim", " • "));

	const parts2 = [
		theme.fg("muted", ` ${cost < 1 ? cost.toFixed(5) : cost.toFixed(2)}`)];
	if (state.provider) parts2.push(theme.fg("dim", ` ${state.provider}`));

	const stats2 = parts2.join(theme.fg("dim", " • ")); 

	const left = [
		sessionTitle ? theme.fg("text", sessionTitle) : "New session",
		truncateToWidth(version, leftW),
		truncateToWidth(meta, leftW),
		stats,
		stats2,
	];

	return Array.from({ length: BAR_ROWS }, (_, row) => {
		const logo = padTo(LOGO(theme)[row] ?? "", logoW);
		const middle = padTo(truncateToWidth(left[row] ? ` ${left[row]}` : "", leftW), leftW);
		const right = padTo(rightLines[row] ?? RIGHT_ROWS[row] ?? "", rightW);
		return truncateToWidth(`${logo} ${middle} ${right}`, width);
	});
}

/** The full bar: a border row on top, the bar rows, a border row at the bottom. */
export function topBarLines(theme: Theme, width: number): string[] {
	const border = theme.fg("border", truncateToWidth("─".repeat(width), width));
	return [border, ...barLines(theme, width), border];
}

/** Blank rows matching the pinned bar (border + BAR_ROWS + border), so the overlay never hides transcript content. */
export const TOP_BAR_ROWS = BAR_ROWS + 1;

/**
 * Reserve the bar's height as the document's first element.
 *
 * Pi has no top inset for overlays, so the transcript's first rows sit under the
 * bar. Replacing the header slot with a spacer pushes real content below it.
 */
export function installBarSpacer(ctx: ExtensionContext): void {
	ctx.ui.setHeader((_tui, _theme) => ({
		render: (_width: number): string[] => Array.from({ length: TOP_BAR_ROWS }, () => ""),
		invalidate() {},
	}));
}

let headerClose: (() => void) | undefined;

/**
 * Pin the bar to the top of the terminal.
 *
 * Pi has no pinned top slot: row 0 belongs to the scroll view. So the bar is a
 * non-capturing overlay. It draws over the top bar rows of the transcript and
 * keeps keyboard focus on the editor.
 */
export function installTopBar(ctx: ExtensionContext): void {
	void ctx.ui
		.custom<void>(
			(tui, theme, _keybindings, done) => {
				state.tui = tui;
				headerClose = () => done(undefined);
				return {
					render: (width: number): string[] => topBarLines(theme, width),
					invalidate() { },
				};
			},
			{
				overlay: true,
				overlayOptions: { anchor: "top-left", offsetX: 0, offsetY: 0, width: "100%", nonCapturing: true },
			},
		)
		.catch(() => { });
}

/** Close the bar overlay, if it is open. */
export function closeTopBar(): void {
	headerClose?.();
	headerClose = undefined;
}
