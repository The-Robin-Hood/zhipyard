/** The tool set. Deterministic: after this runs, the roster is FRONTLINER's. */
import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import { ROSTER } from "./config.ts";

function resolve(available: string[]): string[] {
	const known = new Set(available);
	const kept = ROSTER.keep.filter((name) => known.has(name));
	const rest = ROSTER.own ? [] : available.filter((name) => !ROSTER.keep.includes(name));
	const dropped = new Set(ROSTER.drop);
	return [...kept, ...rest].filter((name) => !dropped.has(name));
}

export function installRoster(pi: ExtensionAPI, ctx: ExtensionContext): void {
	const available = pi.getAllTools().map((tool) => tool.name);
	const wanted = resolve(available);
	if (wanted.length === available.length && wanted.every((name) => pi.getActiveTools().includes(name))) return;
	pi.setActiveTools(wanted);

	const lost = ROSTER.keep.filter((name) => !wanted.includes(name));
	if (lost.length > 0 && ctx.mode === "tui") {
		ctx.ui.notify(`frontliner: unavailable tools ${lost.join(", ")}`, "warning");
	}
}

export function describeRoster(pi: ExtensionAPI): string {
	const active = pi.getActiveTools();
	return `${active.length} active: ${active.join(", ") || "(none)"}`;
}
