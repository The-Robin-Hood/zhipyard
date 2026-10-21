#!/usr/bin/env bun
/**
 * hephaestus — the forge, on the pi-durable engine. One implement→review loop.
 *
 *   bun run extensions/hephaestus/run.ts "<task>" [--attempts N]
 *                                              [--implement-model M]
 *                                              [--review-model M]
 *                                              [--implementer <id|file>]
 *                                              [--reviewer <id|file>]
 *                                              [--resume <run-dir>]
 *
 * Role specs live in crew/*.md (frontmatter carries the model + caps). The
 * attempt state machine is durable: transcripts, tools, and verdicts live in
 * the run dir under pi-durable's storage, and every submit uses a stable
 * requestId (impl-N / review-N), so a killed process resumes exactly where it
 * stopped — re-submits dedupe against the stored submission. Artifacts land
 * in .factory/runs/<dir>/; the human merges, the runner never does.
 */

import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

// The engine: durable tasks, tool calls, and transcripts on file storage.
import { BACKGROUND_CONTEXT, type Context } from "@earendil-works/chord/context";
import { ModelRuntime } from "@earendil-works/pi-coding-agent";
import type { Conversation, ConversationId } from "@earendil-works/pi-durable";
import { createRegistry, Harness } from "@earendil-works/pi-durable";
import { NodeExecutionEnv } from "@earendil-works/pi-durable/env/node";
import { openNodeJsonlStorage } from "@earendil-works/pi-durable/storage/jsonl/node";
import { CodingTools } from "@earendil-works/pi-durable/tools";

import { agentModel, resolveSpec, responseStatus } from "./spec.ts";

const cx: Context = BACKGROUND_CONTEXT;

// ── arguments ──

const args = process.argv.slice(2);
const flag = (name: string): string | undefined => {
	const i = args.indexOf(`--${name}`);
	return i >= 0 ? args[i + 1] : undefined;
};
const task = args.find((a, i) => !a.startsWith("--") && (i === 0 || !args[i - 1].startsWith("--"))) ?? "";
const attempts = Math.max(1, Number(flag("attempts") ?? 1));
const resumeDir = flag("resume");
const usage = (): never => {
	console.error(
		'usage: bun run extensions/hephaestus/run.ts "<task>" [--attempts N] [--implement-model M] [--review-model M] [--implementer <id|file>] [--reviewer <id|file>] [--resume <dir>]',
	);
	process.exit(2);
};

// ── helpers ──

/** Split "provider/rest/of/id" — openrouter ids carry slashes themselves. */
const parseModel = (m: string): { provider: string; modelId: string; vendor: string } => {
	const cut = m.indexOf("/");
	if (cut < 0) throw new Error(`model id must be "provider/model": ${m}`);
	const rest = m.slice(cut + 1);
	return { provider: m.slice(0, cut), modelId: rest, vendor: rest.split("/")[0] };
};

const slug = (s: string): string =>
	s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 32) || "task";

const git = (argv: string[]): { stdout: string; stderr: string } => {
	const r = spawnSync("git", argv, { encoding: "utf-8", maxBuffer: 32 * 1024 * 1024 });
	return { stdout: (r.stdout ?? "").toString(), stderr: (r.stderr ?? "").toString() };
};

/** Final assistant text from the conversation's committed transcript. */
async function lastAnswer(conv: Conversation): Promise<string> {
	const view = await conv.viewState(cx);
	const entries = view.value.entries as readonly { kind: string; model?: readonly unknown[] }[];
	for (let i = entries.length - 1; i >= 0; i--) {
		const entry = entries[i];
		if (entry.kind !== "pi.assistant") continue;
		const msg = (entry.model?.[0] ?? {}) as { content?: Array<{ type: string; text?: string }> };
		const text = (msg.content ?? [])
			.filter((b) => b.type === "text")
			.map((b) => b.text ?? "")
			.join("")
			.trim();
		if (text) return text;
	}
	return "";
}

/** The model id after "verdict:" in a review; "" when unparseable. */
const verdictOf = (review: string): string => review.match(/^verdict:\s*(approve|reject)\b/m)?.[1] ?? "";

// ── guards & setup ──

if (!task && !resumeDir) usage();

const REPO = process.cwd();
const runDir = resumeDir ? resumeDir : join(REPO, ".factory", "runs", `${new Date().toISOString().replace(/[:.]/g, "-").slice(0, 19)}-${slug(task)}`);

const visionSpec = resolveSpec(flag("implementer"), "agent.vision", "vision.md");
const ultronSpec = resolveSpec(flag("reviewer"), "agent.ultron", "ultron.md");
const vision = parseModel(agentModel(visionSpec, flag("implement-model")));
const reviewer = parseModel(agentModel(ultronSpec, flag("review-model")));
if (vision.vendor === reviewer.vendor) throw new Error("implementer and reviewer must be different vendors");

const visionBody = visionSpec.body;
const reviewerBody = ultronSpec.body;

if (!resumeDir) {
	if (git(["rev-parse", "--is-inside-work-tree"]).stderr.trim()) throw new Error("not a git repository");
	if (git(["status", "--porcelain"]).stdout.trim())
		throw new Error("working tree not clean — forge runs start from a clean branch (stash or commit first)");
	if (existsSync(runDir)) throw new Error(`run dir already exists: ${runDir}`);
	mkdirSync(runDir, { recursive: true });
	writeFileSync(
		join(runDir, "spec.yaml"),
		`task: ${JSON.stringify(task)}\ncreated: ${new Date().toISOString()}\nimplementer: ${vision.provider}/${vision.modelId}\nreviewer: ${reviewer.provider}/${reviewer.modelId}\nimplementer_id: ${visionSpec.id}\nreviewer_id: ${ultronSpec.id}\nattempts_max: ${attempts}\nengine: pi-durable\n`,
	);
}
console.log(`forge run: ${runDir}`);

// ── the durable harness ──

const storage = await openNodeJsonlStorage(runDir, cx);
const registry = createRegistry();
registry.install(CodingTools);
const models = await ModelRuntime.create();
const harness = await Harness.open(storage, {
	models,
	registry,
	env: ({ cwd }) => new NodeExecutionEnv({ cwd: cwd ?? REPO }),
}, cx);
harness.resume();
process.on("SIGINT", () => void harness.close(cx).finally(() => process.exit(130)));

const implementer = await harness.root(cx, { agent: { model: { provider: vision.provider, modelId: vision.modelId }, extensions: [CodingTools], instructions: visionBody, cwd: REPO } });

// The reviewer is a separate conversation with no tools: it sees the diff, not
// the repository. On resume, reacquire it deterministically (first non-root).
let reviewerId: ConversationId | undefined;
{
	const page = await storage.scanConversations({ order: "ascending" } as never, 10, undefined, cx);
	reviewerId = page.items.find((c) => c.id !== implementer.id)?.id;
}
const reviewConv = reviewerId ? await harness.conversation(reviewerId, cx) : undefined;
if (!reviewConv) {
	const created = await harness.createConversation(
		{
			ownership: { kind: "ownerless" },
			agent: { model: { provider: reviewer.provider, modelId: reviewer.modelId }, extensions: [], tools: [], instructions: reviewerBody },
		},
		cx,
	);
	reviewerId = created.id;
}
// The stored agent is the truth on resume — the spec may name a different reviewer than the run recorded.
const reviewTeam = reviewConv ?? (await harness.conversation(reviewerId!, cx))!;
const storedModel = (await reviewTeam.agent(cx)).model;
if (storedModel) {
	reviewer.provider = storedModel.provider;
	reviewer.vendor = storedModel.modelId.split("/")[0]!;
	reviewer.modelId = storedModel.modelId;
}

/** Submit (deduped by requestId) and wait for the answer to land. */
async function settledAnswer(convId: ConversationId, requestId: string, content: string): Promise<string> {
	const conv = convId === implementer.id ? implementer : ((await harness.conversation(convId, cx))!);
	const submission = await conv.submit({ type: "input", content, requestId }, cx);
	const settled = await submission.wait(cx);
	if (settled.status !== "done") {
		const reason = (settled as { reason?: string }).reason ?? "unknown";
		throw new Error(`${requestId} did not complete: ${reason}`);
	}
	return lastAnswer(conv);
}

// ── pipeline: the artifact ledger is the truth; requestIds make reruns free ──

let status = "exhausted";
for (let attempt = 1; attempt <= attempts; attempt++) {
	const diffPath = join(runDir, `implement.attempt${attempt}.diff`);
	const reviewPath = join(runDir, `review.attempt${attempt}.yaml`);

	// 1. implementation
	if (!existsSync(diffPath)) {
		const notes = attempt > 1 ? readFileSync(join(runDir, `review.attempt${attempt - 1}.yaml`), "utf-8") : "";
		console.log(`implement (attempt ${attempt}/${attempts}) via ${vision.provider}/${vision.modelId}...`);
		await settledAnswer(
			implementer.id,
			`impl-${attempt}`,
			`${visionBody}\n\n# Task\n${task}${notes ? `\n\n# Reviewer notes from the rejected previous attempt. Address every point.\n${notes}` : ""}`,
		);
		const diff = git(["diff", "HEAD"]).stdout;
		writeFileSync(diffPath, diff);
		if (!diff.trim()) {
			console.error("implementer made no changes");
			status = "empty-diff";
			break;
		}
	}

	// 2. review
	if (!existsSync(reviewPath)) {
		const diff = readFileSync(diffPath, "utf-8");
		console.log(`review (attempt ${attempt}) via ${reviewer.provider}/${reviewer.modelId}...`);
		const review = await settledAnswer(
			reviewerId!,
			`review-${attempt}`,
			`${reviewerBody}\n\n# Task\n${task}\n\n# Diff\n\`\`\`diff\n${diff.slice(0, 200_000)}\n\`\`\``,
		);
		writeFileSync(reviewPath, review);
	}

	// 3. verdict gate
	const reviewText = readFileSync(reviewPath, "utf-8");
	// A blocked or escalated review stops the loop — retrying costs money and the human owns the call.
	const reviewStatus = responseStatus(reviewText);
	if (reviewStatus === "blocked" || reviewStatus === "escalated") {
		status = reviewStatus;
		break;
	}
	const verdict = verdictOf(reviewText);
	if (!verdict) {
		console.error(
			`reviewer output not parseable (expected "verdict: approve" or "verdict: reject"):\n${reviewText.slice(0, 400)}`,
		);
		status = "unparseable-review";
		break;
	}
	if (verdict === "approve") {
		status = "approved";
		break;
	}
	console.log(`rejected (attempt ${attempt})`);
}

// ── gate ──

try {
	const usage2 = (await harness.usage(cx)) as { models?: Record<string, { totalTokens?: number; cost?: { total?: number } }> };
	writeFileSync(join(runDir, "usage.json"), JSON.stringify(usage2.models ?? {}, null, 2));
} catch {
	// usage doc is best-effort bookkeeping; never fail the gate over it
}
await harness.close(cx);
writeFileSync(join(runDir, "status"), `${status}\n`);

if (status === "approved") {
	console.log(`\nAPPROVED by ${reviewer.provider}/${reviewer.modelId}. You merge — the runner never does. Artifacts: ${runDir}`);
	process.exit(0);
}
console.error(`\n${status.toUpperCase()} after ${attempts} attempt(s). Artifacts: ${runDir}`);
process.exit(1);
