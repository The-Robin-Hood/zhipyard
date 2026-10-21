/**
 * Smoke test for the forge: the bus, the wire, the guard and the approval.
 *
 *   bun run extensions/hephaestus/smoke.ts [--offline]
 *
 * --offline runs only the tmux mechanics (no model, no cost). The full run
 * makes two cheap model calls: one for a plain reply, one for a guarded tool
 * (bash) that must be blocked, asked for, approved and retried.
 *
 * It leaves nothing behind: every session, file and mailbox it creates is
 * removed. It talks to the real bus socket, so never run it while a real
 * worker of the same name is up (the names carry the pid).
 */
import { existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import * as bus from "./bus.ts";
import { HEPHAESTUS } from "./config.ts";
import { drainMail, sendTo, slaveAlive, spawnSlave, type MailEvent } from "./wire.ts";

const offline = process.argv.includes("--offline");
const pid = process.pid;
const session = `smoke-${pid}`;
const agent = `smoke-${pid}`;
const script = `/tmp/zeus-smoke-${pid}.sh`;
const marker = `/tmp/zeus-smoke-${pid}.txt`;
const mailDir = join(process.cwd(), ".factory", "mail", agent);

let failed = 0;
const check = (name: string, ok: boolean, detail = ""): void => {
	if (!ok) failed++;
	console.log(`  ${ok ? "ok  " : "FAIL"}  ${name}${detail ? ` — ${detail}` : ""}`);
};
const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

/** Poll a mailbox until a mail matches; null on timeout. */
async function waitForMail(
	timeoutMs: number,
	match: (m: MailEvent) => boolean,
): Promise<MailEvent | null> {
	const until = Date.now() + timeoutMs;
	while (Date.now() < until) {
		const hit = drainMail(agent).find(match);
		if (hit) return hit;
		await sleep(2000);
	}
	return null;
}

/** Poll until a file exists; its content or null on timeout. */
async function waitForFile(path: string, timeoutMs: number): Promise<string | null> {
	const until = Date.now() + timeoutMs;
	while (Date.now() < until) {
		if (existsSync(path)) return readFileSync(path, "utf8").trim();
		await sleep(500);
	}
	return null;
}

/** The auth the worker will boot with; without it the worker cannot answer. */
function authPresent(): boolean {
	const dir = process.env.PI_CODING_AGENT_DIR ?? join(homedir(), ".pi", "agent");
	return existsSync(join(dir, "auth.json"));
}

async function main(): Promise<void> {
	console.log(`forge smoke test (pid ${pid})`);

	// ── 1. the bus: spawn, list, type in, kill ──
	console.log("\nbus:");
	writeFileSync(script, `read -r line\necho "$line" > ${marker}\nsleep 30\n`);
	check("spawn a session", bus.spawnSession(session, "/tmp", ["sh", script]));
	check("hasSession sees it", bus.hasSession(session));
	check("panes lists it", bus.panes().some((p) => p.session === session));
	check("sendKeys types in", bus.sendKeys(session, "hello-smoke"));
	const got = await waitForFile(marker, 15_000);
	check("the worker received the text", got === "hello-smoke", got ?? "(no marker file)");
	check("killSession", bus.killSession(session));
	check("hasSession after kill", !bus.hasSession(session));

	if (offline) {
		console.log("\n--offline: skipping the model phases");
		return;
	}
	if (!authPresent()) {
		console.log("\nno auth for a worker (PI_CODING_AGENT_DIR / ~/.pi/agent/auth.json) — model phases skipped");
		return;
	}

	// ── 2. a real worker answers over the wire ──
	console.log("\nworker:");
	check("spawn a worker", spawnSlave(agent, process.cwd(), HEPHAESTUS.model));
	await sleep(HEPHAESTUS.pumpMs + 2000);
	check("the worker is alive", slaveAlive(agent));
	sendTo(agent, "Reply with exactly: SMOKE-OK and nothing else.");
	const reply = await waitForMail(180_000, (m) => m.kind === "idle" && !!m.text);
	check("it replied over the mail bus", reply?.text?.includes("SMOKE-OK") === true, reply?.text?.slice(0, 60) ?? "(no mail)");

	// ── 3. the guard blocks, asks, and the approval lets the retry through ──
	console.log("\nguard:");
	sendTo(agent, "Now run the bash command 'echo SMOKE-BASH' and report the exact output.");
	const ask = await waitForMail(180_000, (m) => m.kind === "ask");
	check("the guard blocked the tool and asked", ask?.kind === "ask" && ask?.tool === "bash", ask?.tool ?? "(no ask)");
	// what the dispatcher's confirm dialog sends on "Yes":
	sendTo(agent, "forge:allow bash — approved by the dispatcher; continue the task.");
	const done = await waitForMail(180_000, (m) => m.kind === "idle" && !!m.text?.includes("SMOKE-BASH"));
	check("the retry ran and reported the output", !!done, done?.text?.slice(0, 60) ?? "(no mail)");
}

try {
	await main();
} catch (err) {
	failed++;
	console.error("  FAIL  unexpected error:", err instanceof Error ? err.message : err);
} finally {
	bus.killSession(session);
	bus.killSession(agent);
	rmSync(script, { force: true });
	rmSync(marker, { force: true });
	rmSync(mailDir, { recursive: true, force: true });
}

console.log(failed ? `\n${failed} check(s) failed` : "\nall checks passed");
process.exit(failed ? 1 : 0);
