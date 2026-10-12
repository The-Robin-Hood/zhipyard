/** Logo and bar dimensions. */
import type { Theme } from "@earendil-works/pi-coding-agent";

/**
 * The logo. The block body is accent; the two glyphs keep their own colours.
 * Each line is coloured on its own, because pi resets styling after every line.
 */
export function LOGO(theme: Theme): string[] {
	const body = (line: string) => theme.fg("accent", line);
	return [
		body(" █████████"),
		body(" ▀▀▀▀▀████"),
		body("  ") + theme.fg("success", "\uE007 ") + body("▄███▀"),
		body("  ▄███▀ ") + theme.fg("warning", "\uE22C "),
		body(" █████████"),
	];
}

/** Bar height: the logo decides, with 3 rows reserved for the text. */
export const BAR_ROWS = 5;

/** Right column of the bar. Up to 3 lines; "" leaves a row empty. */
export const RIGHT_ROWS = ["", "", ""];
