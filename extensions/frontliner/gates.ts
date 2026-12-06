/** Call gates: what may run, where it may write. Both fail closed. */
import { isToolCallEventType, type ExtensionContext, type ToolCallEvent } from "@earendil-works/pi-coding-agent";
import { isAbsolute, relative, resolve } from "node:path";
import { homedir } from "node:os";
import { fileURLToPath } from "node:url";
import { FRONTLINER, GATES } from "./config.ts";
import { judgeCommand, riskyCommand } from "./judge.ts";
import { guardState } from "./state.ts";

type Verdict = { block: true; reason: string } | undefined;

function matches(input: string, rules: readonly (string | RegExp)[]): string | undefined {
	for (const rule of rules) {
		if (typeof rule === "string" ? input.includes(rule) : rule.test(input)) return String(rule);
	}
	return undefined;
}

/**
 * What pi will actually do with the path, not what the string looks like. pi normalises before it
 * resolves (`path-utils.ts` `resolveToCwd`): `@` is stripped, `~/` expands, `file://` converts. The
 * gate read the raw string, so `~/.bashrc`, `@/etc/hosts` and `file:///etc/hosts` all looked local
 * while pi wrote to $HOME and /etc. Mirroring the normalisation is the whole point of this function.
 *
 * `normalizePath` is not exported by the SDK, so this tracks it by hand. If pi adds a case, add it
 * here too — a missing rule is a silent bypass, not a warning.
 */
function piResolved(path: string, cwd: string): string {
	let p = path;
	if (p.startsWith("@")) p = p.slice(1);
	if (p === "~") p = homedir();
	else if (p.startsWith("~/")) p = homedir() + p.slice(1);
	if (/^file:\/\//.test(p)) {
		try {
			p = fileURLToPath(p);
		} catch {
			// A malformed file URL cannot be resolved; leave it and let the string check catch it.
		}
	}
	return resolve(cwd, p);
}

export function isOutsideCwd(path: string, cwd: string): boolean {
	const rel = relative(resolve(cwd), piResolved(path, cwd));
	return rel !== "" && (rel.startsWith("..") || isAbsolute(rel));
}

const approved = new Set<string>();

/** `session_start`: a yes is about one call in one run, not a standing permission. */
export function clearApprovals(): void {
	approved.clear();
}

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
		const judgment = await judgeCommand(ctx, command);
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
	const why = matches(path, GATES.protectedPaths) ?? (GATES.confirmOutsideCwd && isOutsideCwd(path, ctx.cwd) ? "outside cwd" : undefined);
	return why ? confirm(ctx, "Protected path", why, path, key) : undefined;
}

async function confirm(ctx: ExtensionContext, title: string, why: string, detail: string, key: string): Promise<Verdict> {
	const reason = `frontliner: ${title} (${why})`;
	if (!ctx.hasUI) return { block: true, reason };
	if (!(await ctx.ui.confirm(title, `${detail}\n\n${why}`))) return { block: true, reason };
	approved.add(key);
	return undefined;
}
