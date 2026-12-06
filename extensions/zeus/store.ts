/**
 * store — zeus's durable state, keeper of the single `zeus-data` session record
 * (formerly hestia's event bus, now plain calls). Everything persists as one
 * merged record under one custom entry; each consumer owns its section's shape,
 * the store owns the merge, the append and the rebuild.
 *
 * Shape is load-bearing: the record key and section names must stay stable, or
 * pre-merge sessions lose their history on resume.
 */

import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import type { BillRecord, SkinRecord } from "./types.ts";

/** Custom-entry type under which the merged record is appended. */
export const RECORD_KEY = "zeus-data";
/** Section billing writes under. Named for the old daemon so old sessions restore. */
export const BILL_SECTION = "athena";
/** Section the skin's choices persist under (Iris — the rainbow, colors). New name: additive, safe. */
export const UI_SECTION = "iris";

// section name -> its slice of the merged record
const sections = new Map<string, unknown>();

/** Rebuild from the active branch: the last merged record is current state. */
export function restore(ctx: ExtensionContext): number {
	sections.clear();
	for (const entry of ctx.sessionManager.getBranch()) {
		if (entry.type === "custom" && entry.customType === RECORD_KEY && entry.data) {
			for (const [name, data] of Object.entries(entry.data as Record<string, unknown>)) {
				sections.set(name, data);
			}
		}
	}
	return sections.size;
}

/** The persisted bill, or undefined when nothing was billed yet. */
export function readBill(): BillRecord | undefined {
	return sections.get(BILL_SECTION) as BillRecord | undefined;
}

/** The skin's persisted choices, or {} before the first adoption. */
export function readSkin(): SkinRecord {
	return (sections.get(UI_SECTION) as SkinRecord) ?? {};
}

/**
 * A section as stored, for a consumer that owns its shape. `undefined` before the first write.
 * The store hands back what it kept without knowing what it means.
 */
export function readSection<T = unknown>(section: string): T | undefined {
	return sections.get(section) as T | undefined;
}

/** Merge one section and append the merged record to the session. */
export function writeSection(pi: ExtensionAPI, section: string, data: unknown): void {
	sections.set(section, data);
	pi.appendEntry(RECORD_KEY, Object.fromEntries(sections));
}
