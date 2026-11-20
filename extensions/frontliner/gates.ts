/** Call gates: what may run, where it may write. Both fail closed. */
import { isToolCallEventType, type ExtensionContext, type ToolCallEvent } from "@earendil-works/pi-coding-agent";
import { isAbsolute, relative, resolve } from "node:path";
import { FRONTLINER, GATES } from "./config.ts";
import { judgeCommand, riskyCommand } from "./judge.ts";
import { guardState, lastTask } from "./state.ts";

type Verdict = { block: true; reason: string } | undefined;

function matches(input: string, rules: readonly (string | RegExp)[]): string | undefined {
	for (const rule of rules) {
		if (typeof rule === "string" ? input.includes(rule) : rule.test(input)) return String(rule);
	}
	return undefined;
}

function outsideCwd(path: string, cwd: string): boolean {
	const rel = relative(cwd, resolve(cwd, path));
	return rel !== "" && (rel.startsWith("..") || isAbsolute(rel));
}

const approved = new Set<string>();

export async function gate(event: ToolCallEvent, ctx: ExtensionContext): Promise<Verdict> {
	// Off means off: no static list, no classifier, no path protection.
	if (!guardState.enabled) return undefined;

	if (isToolCallEventType("bash", event)) {
		const command = event.input.command;
		const key = `bash:${command}`;
		if (approved.has(key)) return undefined;

		const statik = riskyCommand(command);
		if (statik) return confirm(ctx, "Blocked command", `on the static list: ${statik}`, command, key);

		if (!GATES.classifier.enabled) return undefined;
		const judgment = await judgeCommand(ctx, command, lastTask());
		if (judgment.outcome === "clear") {
			approved.add(key);
			// A downgraded clear is a decision made for want of a prompt. Record it.
			if (judgment.downgraded && FRONTLINER.logJudgment) console.error(`frontliner: ran unasked (${judgment.reason}): ${command}`);
			return undefined;
		}
		return confirm(ctx, "Review command", judgment.reason, command, key);
	}

	const path = (event.input as { path?: unknown }).path;
	if (event.toolName !== "write" && event.toolName !== "edit") return undefined;
	if (typeof path !== "string") return undefined;

	const key = `path:${resolve(ctx.cwd, path)}`;
	if (approved.has(key)) return undefined;
	const why = matches(path, GATES.protectedPaths) ?? (GATES.confirmOutsideCwd && outsideCwd(path, ctx.cwd) ? "outside cwd" : undefined);
	return why ? confirm(ctx, "Protected path", why, path, key) : undefined;
}

async function confirm(ctx: ExtensionContext, title: string, why: string, detail: string, key: string): Promise<Verdict> {
	const reason = `frontliner: ${title} (${why})`;
	if (!ctx.hasUI) return { block: true, reason };
	if (!(await ctx.ui.confirm(title, `${detail}\n\n${why}`))) return { block: true, reason };
	approved.add(key);
	return undefined;
}
