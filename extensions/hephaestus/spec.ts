/**
 * hephaestus — crew specs: the frontmatter contract, read by the runner.
 *
 * A spec is `crew/<file>.md` with YAML frontmatter (name, id, role, tier,
 * reports_to, model.primary, tools, permissions) and a markdown body that
 * becomes the agent's instructions. This file is the only place that knows
 * the shape; run.ts asks for a spec by id and gets a model + a body.
 */

import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { parseFrontmatter } from "@earendil-works/pi-coding-agent";

export type CrewSpec = {
	/** Frontmatter `id` ("agent.vision"), or "" when the spec has none. */
	id: string;
	frontmatter: Record<string, unknown>;
	/** The markdown body — the agent's instructions, frontmatter stripped. */
	body: string;
};

/** Read one spec file. */
export const loadSpec = (path: string): CrewSpec => {
	const { frontmatter, body } = parseFrontmatter<Record<string, unknown>>(readFileSync(path, "utf-8"));
	return { id: String(frontmatter.id ?? ""), frontmatter, body };
};

/** The crew directory, next to this file. */
const CREW_DIR = join(fileURLToPath(new URL(".", import.meta.url)), "crew");

/** Find a spec by frontmatter id ("agent.vision"); the filename is the fallback. */
export const crewSpec = (id: string, file: string): CrewSpec => {
	const dir = CREW_DIR;
	for (const name of readdirSync(dir)) {
		if (!name.endsWith(".md")) continue;
		const spec = loadSpec(join(dir, name));
		if (spec.id === id || spec.id === id.replace(/^agent\./, "")) return spec;
	}
	return loadSpec(join(dir, file));
};

/** The model a spec runs on: `model.primary`, a scalar `model:`, or a CLI override. */
export const agentModel = (spec: CrewSpec, cliModel?: string): string => {
	if (cliModel) return cliModel;
	const m = spec.frontmatter.model;
	const primary = typeof m === "string" ? m : (m as { primary?: string } | undefined)?.primary;
	if (!primary) throw new Error(`no model.primary in spec ${spec.id || "?"}`);
	return primary;
};

/** The `status:` an agent reported in its reply (done | partial | blocked | escalated). */
export const responseStatus = (reply: string): string => reply.match(/^status:\s*([a-z]+)/m)?.[1] ?? "";

/** A spec by id ("agent.vision"), by path to a .md file, or the default pair. */
export const resolveSpec = (arg: string | undefined, id: string, file: string): CrewSpec => {
	if (!arg) return crewSpec(id, file);
	if (arg.endsWith(".md") || arg.includes("/")) return loadSpec(arg);
	return crewSpec(arg, file);
};

// Self-check: both shipped specs parse, and a nested model block resolves.
if (import.meta.main) {
	const v = crewSpec("agent.vision", "vision.md");
	const u = crewSpec("agent.ultron", "ultron.md");
	const nested = loadSpec(join(CREW_DIR, "vision.md"));
	console.log(`${v.id}: ${agentModel(v)} / ${u.id}: ${agentModel(u)}`);
	if (!nested.body.trim()) throw new Error("spec body is empty");
	if (responseStatus("status: escalated\nsummary: x") !== "escalated") throw new Error("status parse broke");
	console.log("spec contract ok");
}
