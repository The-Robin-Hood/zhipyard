/**
 * synth — the loader and validator for the specs under `specs/`.
 *
 * A synth is a machine-readable persona: YAML frontmatter is the contract,
 * the markdown body is its prompt. Everything downstream (dispatch, roster,
 * escalation) reads through here, so a malformed spec must surface as a
 * diagnostic, never break discovery — one bad file cannot hide the rest.
 */

import * as fs from "node:fs";
import { parseFrontmatter } from "@earendil-works/pi-coding-agent";

/** Tools a spec may name: pi built-ins plus the forge's own contract. */
const KNOWN_TOOLS = new Set([
	"read",
	"write",
	"edit",
	"bash",
	"grep",
	"find",
	"ls",
	"forge_dispatch",
	"forge_reply",
	"forge_wait",
	"forge_ask",
	"synth_roster",
]);

/** Frontmatter keys this loader understands; anything else draws a warning. */
const KNOWN_KEYS = new Set([
	"name",
	"id",
	"description",
	"role",
	"tier",
	"reports_to",
	"escalates_to",
	"model",
	"tools",
	"permissions",
	"reply",
]);

/** One synth persona, read from `specs/<file>.md`. */
export interface SynthSpec {
	file: string;
	id: string;
	name: string;
	description: string;
	role: string;
	tier?: string;
	/** Routing channel: "human" or another synth's id. */
	reportsTo?: string;
	escalatesTo?: string;
	model: { primary: string; fallback?: string };
	tools: string[];
	permissions?: { write?: string[] };
	/** The reply envelope the driver demands of this synth's final message. */
	reply?: { required: string[]; optional?: string[]; enums?: Record<string, string[]> };
}

/** One thing wrong (or risky) about one spec. `error` refuses dispatch; `warning` does not. */
export interface SynthDiagnostic {
	file: string;
	id?: string;
	level: "error" | "warning";
	message: string;
}

const isStr = (v: unknown): v is string => typeof v === "string" && v.trim().length > 0;
const strArr = (v: unknown): string[] | undefined =>
	Array.isArray(v) && v.every((e) => typeof e === "string") ? (v as string[]) : undefined;

/** Parse and shape-validate one spec from raw text. Pure; cross-file rules live in `loadSynths`. */
export function parseSynthSpec(raw: string, file: string): { spec?: SynthSpec; diagnostics: SynthDiagnostic[] } {
	const diagnostics: SynthDiagnostic[] = [];
	let fm: Record<string, unknown>;
	try {
		fm = parseFrontmatter(raw).frontmatter as Record<string, unknown>;
	} catch (e) {
		return { diagnostics: [{ file, level: "error", message: `frontmatter is not parseable YAML: ${(e as Error).message}` }] };
	}
	if (!fm || typeof fm !== "object" || Object.keys(fm).length === 0) {
		return { diagnostics: [{ file, level: "error", message: "no frontmatter — a synth needs a YAML contract" }] };
	}

	for (const key of Object.keys(fm)) {
		if (!KNOWN_KEYS.has(key)) diagnostics.push({ file, level: "warning", message: `unknown frontmatter key: ${key}` });
	}

	const id = isStr(fm.id) ? fm.id.trim() : undefined;
	if (!id) diagnostics.push({ file, level: "error", message: "id is required" });
	else if (!/^[a-z0-9._-]+$/.test(id)) diagnostics.push({ file, id, level: "error", message: `id must be lowercase kebab/dotted: ${id}` });

	for (const key of ["name", "description", "role"] as const) {
		if (!isStr(fm[key])) diagnostics.push({ file, id, level: "error", message: `${key} is required` });
	}

	const model = (fm.model ?? {}) as { primary?: unknown; fallback?: unknown };
	const primary = isStr(model.primary) ? model.primary.trim() : undefined;
	if (!primary) diagnostics.push({ file, id, level: "error", message: "model.primary is required" });
	else if (!primary.includes("/")) diagnostics.push({ file, id, level: "warning", message: `model.primary has no provider prefix: ${primary}` });
	const fallback = isStr(model.fallback) ? model.fallback.trim() : undefined;

	const tools = strArr(fm.tools);
	if (!tools || tools.length === 0) {
		diagnostics.push({ file, id, level: "error", message: "tools must be a non-empty list" });
	} else {
		for (const tool of tools) {
			if (!KNOWN_TOOLS.has(tool)) diagnostics.push({ file, id, level: "error", message: `unknown tool: ${tool}` });
		}
	}

	let permissions: { write?: string[] } | undefined;
	if (fm.permissions !== undefined) {
		const write = strArr((fm.permissions as { write?: unknown } | undefined)?.write);
		if (!write) {
			diagnostics.push({ file, id, level: "error", message: "permissions must be a map with a write: list" });
		} else {
			permissions = { write };
			for (const p of write) {
				if (p.startsWith("/") || p.split("/").includes("..")) {
					diagnostics.push({ file, id, level: "error", message: `permissions.write path escapes the repo: ${p}` });
				}
			}
		}
	}

	let reply: SynthSpec["reply"];
	if (fm.reply !== undefined && fm.reply !== null && typeof fm.reply === "object") {
		const r = fm.reply as { required?: unknown; optional?: unknown; enums?: unknown };
		const required = strArr(r.required);
		const optional = strArr(r.optional);
		if (!required || required.length === 0) {
			diagnostics.push({ file, id, level: "error", message: "reply.required must be a non-empty list" });
		} else {
			reply = { required };
			if (optional) reply.optional = optional;
			if (r.enums !== undefined) {
				if (!r.enums || typeof r.enums !== "object") {
					diagnostics.push({ file, id, level: "error", message: "reply.enums must be a map of field -> list" });
				} else {
					const parsed: Record<string, string[]> = {};
					for (const [field, values] of Object.entries(r.enums)) {
						const list = strArr(values);
						if (!list || list.length === 0) diagnostics.push({ file, id, level: "error", message: `reply.enums.${field} must be a non-empty list` });
						else parsed[field] = list;
					}
					reply.enums = parsed;
				}
			}
		}
	} else if (fm.reply !== undefined) {
		diagnostics.push({ file, id, level: "error", message: "reply must be a map" });
	}

	for (const key of ["reports_to", "escalates_to"] as const) {
		if (fm[key] !== undefined && !isStr(fm[key])) {
			diagnostics.push({ file, id, level: "error", message: `${key} must be "human" or a synth id` });
		}
	}

	// Identifiable specs stay in the roster even with errors — precheck must
	// show what a synth is AND why it is refused. Unidentifiable ones drop.
	if (!id) return { diagnostics };
	return {
		spec: {
			file,
			id,
			name: isStr(fm.name) ? (fm.name as string) : "",
			description: isStr(fm.description) ? (fm.description as string) : "",
			role: isStr(fm.role) ? (fm.role as string) : "",
			tier: isStr(fm.tier) ? fm.tier : undefined,
			reportsTo: isStr(fm.reports_to) ? fm.reports_to.trim() : undefined,
			escalatesTo: isStr(fm.escalates_to) ? fm.escalates_to.trim() : undefined,
			model: { primary: primary ?? "", fallback },
			tools: tools ?? [],
			permissions,
			reply,
		},
		diagnostics,
	};
}

/** Load every spec under `dir`; cross-file checks (unique ids, resolvable routing). */
export function loadSynths(dir: string): { synths: SynthSpec[]; diagnostics: SynthDiagnostic[] } {
	let files: string[];
	try {
		files = fs.readdirSync(dir).filter((f) => f.endsWith(".md")).sort();
	} catch {
		return { synths: [], diagnostics: [{ file: dir, level: "warning", message: "specs directory missing or unreadable" }] };
	}

	const diagnostics: SynthDiagnostic[] = [];
	const synths: SynthSpec[] = [];
	const byId = new Map<string, SynthSpec>();

	for (const file of files) {
		const path = `${dir}/${file}`;
		let raw: string;
		try {
			raw = fs.readFileSync(path, "utf-8");
		} catch {
			diagnostics.push({ file: path, level: "error", message: "unreadable" });
			continue;
		}
		const { spec, diagnostics: one } = parseSynthSpec(raw, path);
		diagnostics.push(...one);
		if (!spec) continue;
		const clash = byId.get(spec.id);
		if (clash) {
			diagnostics.push({ file: path, id: spec.id, level: "error", message: `duplicate id, also defined in ${clash.file}` });
			continue;
		}
		byId.set(spec.id, spec);
		synths.push(spec);
	}

	for (const s of synths) {
		for (const [channel, target] of [["reportsTo", s.reportsTo], ["escalatesTo", s.escalatesTo]] as const) {
			if (target && target !== "human" && !byId.has(target)) {
				diagnostics.push({ file: s.file, id: s.id, level: "error", message: `${channel} points at unknown synth: ${target}` });
			}
		}
	}

	return { synths, diagnostics };
}

/** True when nothing about this synth (file-level or routing) blocks dispatch. */
export function isDispatchable(spec: SynthSpec, diagnostics: SynthDiagnostic[]): boolean {
	return !diagnostics.some((d) => d.level === "error" && (d.file === spec.file || d.id === spec.id));
}
