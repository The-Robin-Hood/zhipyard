/**
 * hestia — keeper of the factory's durable state. Everything persists under
 * the single `zeus-data` session entry as one merged record: each daemon
 * contributes its own section (named after itself), hestia owns the merge,
 * the append, and the rebuild. Daemons own their section's shape; hestia
 * stores sections opaquely.
 *
 * The bus is synchronous, so these events act as calls:
 *
 *   hestia:read     { daemon, cb }    cb(that daemon's section, or undefined)
 *   hestia:write    { daemon, data }  merge + append the full zeus-data record,
 *                                     broadcast hestia:changed
 *   hestia:changed  { daemon, data }  after every write
 *   hestia:restored { daemons }       after the session_start rebuild
 */

import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";

interface ReadReq {
	daemon: string;
	cb?: (data: unknown) => void;
}
interface WriteReq {
	daemon: string;
	data: unknown;
}

const RECORD_KEY = "zeus-data";

export default function hestia(pi: ExtensionAPI) {
	// daemon name -> its section of the merged record
	const store = new Map<string, unknown>();

	pi.on("session_start", (_event, ctx) => {
		store.clear();
		// Last merged record on the active branch is the current state.
		for (const entry of ctx.sessionManager.getBranch()) {
			if (entry.type === "custom" && entry.customType === RECORD_KEY && entry.data) {
				for (const [daemon, data] of Object.entries(entry.data as Record<string, unknown>)) {
					store.set(daemon, data);
				}
			}
		}
		pi.events.emit("hestia:restored", { daemons: [...store.keys()] });
	});

	pi.events.on("hestia:read", (req) => {
		const { daemon, cb } = req as ReadReq;
		cb?.(store.get(daemon));
	});

	pi.events.on("hestia:write", (req) => {
		const { daemon, data } = req as WriteReq;
		store.set(daemon, data);
		pi.appendEntry(RECORD_KEY, Object.fromEntries(store));
		pi.events.emit("hestia:changed", { daemon, data });
	});
}
