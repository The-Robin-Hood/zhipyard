import { visibleWidth } from "@earendil-works/pi-tui";

export const padTo = (s: string, w: number): string =>
	s + " ".repeat(Math.max(0, w - visibleWidth(s)));

export const formatTokens = (n: number | null | undefined) => {
	if (n == null) return "N/A";
	if (n >= 1_000_000) return (n / 1_000_000).toFixed(1) + "M";
	if (n >= 1_000) return (n / 1_000).toFixed(1) + "K";
	return n.toString();
};
