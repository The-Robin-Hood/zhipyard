/**
 * Self-checks for the synth loader — run with:
 *   bun extensions/synths/synth.check.ts
 *
 * Exercises the two real specs plus synthetic broken ones (isolated temp dir,
 * so one bad file never hides the rest — a real load must be able to say why).
 */
import * as assert from "node:assert/strict";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { isDispatchable, loadSynths, parseSynthSpec } from "./synth.ts";

const here = path.dirname(new URL(import.meta.url).pathname);
const specsDir = path.join(here, "specs");

// 1 · the real roster loads clean, ids and routing resolve
{
	const { synths, diagnostics } = loadSynths(specsDir);
	assert.deepEqual(diagnostics, [], `real specs must be clean: ${JSON.stringify(diagnostics)}`);
	assert.deepEqual(synths.map((s) => s.id), ["agent.ultron", "agent.vision"]);
	assert.equal(synths[0].reportsTo, "agent.vision");
	assert.equal(synths[1].model.primary, "openrouter/xiaomi/mimo-v2.6-pro");
	assert.ok(synths[1].tools.includes("forge_dispatch"));
	console.log("1 · real roster ok");
}

// 2 · minimal valid spec passes
const MINIMAL = `---
id: agent.min
name: MIN
description: minimal
role: tester
model:
  primary: openrouter/x/y
tools: [read, bash]
---
body
`;
{
	const { spec, diagnostics } = parseSynthSpec(MINIMAL, "min.md");
	assert.deepEqual(diagnostics, []);
	assert.equal(spec!.id, "agent.min");
	console.log("2 · minimal spec ok");
}

// 3 · per-file shape errors surface as diagnostics, never throw
{
	assert.equal(parseSynthSpec("no frontmatter here", "x.md").diagnostics[0].level, "error");
	const msgOf = (raw: string) => parseSynthSpec(raw, "x.md").diagnostics.map((d) => d.message).join(" ");
	assert.match(msgOf(MINIMAL.replace("id: agent.min", "")), /id is required/);
	assert.match(msgOf(MINIMAL.replace("[read, bash]", "[read, curl]")), /unknown tool: curl/);
	assert.match(msgOf(MINIMAL.replace("tools: [read, bash]", "tools: [read]\nreply:\n  required: []\n")), /reply\.required/);
	assert.match(msgOf(MINIMAL.replace("tools: [read, bash]", "tools: [read, bash]\npermissions:\n  write: [/etc/**]")), /escapes the repo/);
	assert.match(msgOf(MINIMAL.replace("id: agent.min", "id: Agent Min")), /lowercase/);
	console.log("3 · shape errors ok");
}

// 4 · warnings do not block: unknown key + missing provider prefix load fine
{
	const warny = parseSynthSpec(MINIMAL.replace("id: agent.min", "id: agent.min\nhedge: yes"), "w.md");
	assert.ok(warny.spec, "should still load");
	assert.ok(warny.diagnostics.some((d) => d.level === "warning"));
	console.log("4 · warnings non-blocking ok");
}

// 5 · cross-file rules in a temp dir: duplicate id, dangling routing, bad file beside good file
{
	const dir = fs.mkdtempSync(path.join(os.tmpdir(), "synthcheck-"));
	fs.writeFileSync(path.join(dir, "a.md"), MINIMAL);
	fs.writeFileSync(path.join(dir, "b.md"), MINIMAL); // same id as a.md — a true duplicate
	fs.writeFileSync(path.join(dir, "c.md"), MINIMAL.replace("agent.min", "agent.lonely").replace("name: MIN", "name: LONELY\nreports_to: agent.ghost"));
	fs.writeFileSync(path.join(dir, "bad.md"), "---\n\tbad yaml: [\n---\nbody");
	const { synths, diagnostics } = loadSynths(dir);
	// reference-broken specs stay visible (precheck shows what AND why); the
	// duplicate drops; the unparseable file drops. Use isDispatchable to filter.
	assert.deepEqual(synths.map((s) => s.id), ["agent.min", "agent.lonely"]);
	assert.equal(isDispatchable(synths[0], diagnostics), false, "duplicate id must refuse dispatch");
	assert.equal(isDispatchable(synths[1], diagnostics), false, "dangling routing must refuse dispatch");
	const messages = diagnostics.map((d) => d.message).join(" | ");
	assert.match(messages, /duplicate id/);
	assert.match(messages, /points at unknown synth/);
	assert.match(messages, /not parseable YAML/);
	assert.equal(diagnostics.filter((d) => d.level === "error").length, 3);
	fs.rmSync(dir, { recursive: true, force: true });
	console.log("5 · cross-file rules ok");
}

// 6 · reply envelope shape
{
	const withReply = MINIMAL.replace("---\nbody", "reply:\n  required: [status, summary]\n  enums:\n    status: [done, blocked]\n---\nbody");
	const { spec, diagnostics } = parseSynthSpec(withReply, "r.md");
	assert.deepEqual(diagnostics, []);
	assert.deepEqual(spec!.reply!.required, ["status", "summary"]);
	assert.deepEqual(spec!.reply!.enums!.status, ["done", "blocked"]);
	const badEnums = parseSynthSpec(withReply.replace("[done, blocked]", "nope"), "r.md").diagnostics.map((d) => d.message).join(" | ");
	assert.match(badEnums, /reply\.enums\.status/);
	console.log("6 · reply envelope ok");
}

console.log("ALL SYNTH CHECKS PASSED");
