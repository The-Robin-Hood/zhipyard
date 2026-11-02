

import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { getAgentDir, loadSkillsFromDir } from "@earendil-works/pi-coding-agent";

/** A source path that names real code, not a built-in (`builtin:read`) or inline tool. */
const isRealPath = (path: string | undefined): path is string =>
	!!path && !path.startsWith("builtin:") && !path.startsWith("mcp:") && !path.startsWith("<");

function skillRoots(agentDir: string, cwd: string, settings: ReturnType<ExtensionAPI["getSettings"]>): Set<string> {
	const roots = new Set<string>([
		join(agentDir, "skills"),
		join(homedir(), ".agents", "skills"),
		join(cwd, ".pi", "skills"),
	]);
	for (const source of settings.skills ?? []) roots.add(source);
	for (const entry of settings.packages ?? []) {
		const source = typeof entry === "string" ? entry : entry.source;
		if (source.startsWith("npm:")) roots.add(join(agentDir, "npm", "node_modules", source.slice(4), "skills"));
		else if (source.startsWith("git:")) roots.add(join(agentDir, "git", source.slice(4), "skills"));
	}
	return roots;
}

export function countSkills(pi: ExtensionAPI, cwd: string): number {
	try {
		const agentDir = getAgentDir();
		const found = new Set<string>();
		for (const root of skillRoots(agentDir, cwd, pi.getSettings())) {
			if (!existsSync(root)) continue;
			for (const skill of loadSkillsFromDir({ dir: root, source: "atlas" }).skills) found.add(skill.filePath);
		}
		return found.size;
	} catch {
		return 0;
	}
}

export function countExtensions(pi: ExtensionAPI): number {
	const paths = new Set<string>();
	for (const command of pi.getCommands()) {
		if (command.source === "extension" && isRealPath(command.sourceInfo.path)) {
			paths.add(command.sourceInfo.path);
		}
	}
	for (const tool of pi.getAllTools()) {
		if (isRealPath(tool.sourceInfo?.path)) paths.add(tool.sourceInfo.path);
	}
	return paths.size;
}
