import { VERSION } from "@earendil-works/pi-coding-agent";
import { state } from "../state";

/** True when `a` is a higher release than `b`. Prerelease suffixes are ignored. */
function isNewer(a: string, b: string): boolean {
	const pa = a.split("-")[0].split(".").map(Number);
	const pb = b.split("-")[0].split(".").map(Number);
	for (let i = 0; i < 3; i++) {
		if ((pa[i] ?? 0) !== (pb[i] ?? 0)) return (pa[i] ?? 0) > (pb[i] ?? 0);
	}
	return false;
}

/** Ask npm for the latest pi release. Off the render path; re-renders when it lands. */
export async function checkUpdate(): Promise<void> {
	if (process.env.PI_OFFLINE) return;
	try {
		const res = await fetch("https://registry.npmjs.org/@earendil-works/pi-coding-agent/latest", {
			signal: AbortSignal.timeout(4000),
		});
		if (!res.ok) return;
		const data = (await res.json()) as { version?: unknown };
		if (typeof data.version === "string" && isNewer(data.version, VERSION)) {
			state.latestVersion = data.version;
			state.tui?.requestRender();
		}
	} catch {
		// Offline or slow: keep the bar without the update marker.
	}
}
