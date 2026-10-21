/**
 * The wire: hephaestus's transport between the dispatcher (a pi session off the
 * forge socket) and its slaves (pi sessions in panes on that socket).
 *
 * Downlink  — `tmux send-keys`: work is typed straight into the slave's editor,
 *             so the slave answers from its own full pi session (tools, files).
 * Uplink    — the slave posts mail files under .factory/mail/<agent>/ and then
 *             signals `tmux wait-for -S mail:<agent>`. The dispatcher waits on
 *             that signal with a DETACHED `tmux wait-for` child, so it wakes in
 *             milliseconds and never blocks the TUI: responsive, never stale.
 *
 * Guarded approvals are turn-based: the guard blocks a tool, the slave's turn
 * ends with an `ask` in the mail, and the dispatcher resumes it with an approval
 * message (`forge:allow <tool>`), which the slave's input hook turns into a
 * pass for the retry.
 *
 * The tmux calls themselves live in bus.ts — this file is the protocol.
 */
import type { ChildProcess } from "node:child_process";
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import * as bus from "./bus.ts";

/** True when this pi session itself runs in a pane on the forge socket — a slave. */
export const isSlave = (): boolean => {
	// $TMUX is "<socket>,<pid>,<pane>" — compare only the socket path.
	const sock = (process.env.TMUX ?? "").split(",")[0] ?? "";
	return sock.endsWith(`/${bus.SOCKET}`);
};

// ── downlink ────────────────────────────────────────────────────────────────

/** Spawn a slave: a pi session in a detached pane on the forge socket. */
export function spawnSlave(name: string, cwd: string, model: string): boolean {
	return bus.spawnSession(name, cwd, ["pi", "--model", model]);
}

/** Type a message into the slave's editor and press enter. */
export function sendTo(name: string, text: string): boolean {
	return bus.sendKeys(name, text);
}

export function haltSlave(name: string): boolean {
	return bus.killSession(name);
}

export function slaveAlive(name: string): boolean {
	return bus.hasSession(name);
}

// ── uplink ──────────────────────────────────────────────────────────────────

export type MailKind = "idle" | "ask";

export interface MailEvent {
	file: string;
	kind: MailKind;
	agent: string;
	text?: string;
	tool?: string;
	detail?: string;
}

const mailDir = (agent: string): string => join(process.cwd(), ".factory", "mail", agent);

/** Post an event into the agent's mailbox and wake every waiter on the bus. */
export function postMail(
	agent: string,
	kind: MailKind,
	payload: { text?: string; tool?: string; detail?: string },
): void {
	mkdirSync(mailDir(agent), { recursive: true, mode: 0o700 });
	const file = join(mailDir(agent), `${Date.now()}-${kind}.json`);
	writeFileSync(file, JSON.stringify({ agent, kind, ts: Date.now(), ...payload }, null, 1));
	bus.signal(`mail:${agent}`);
}

/** Read an agent's mailbox, oldest first. Append-only; callers keep a cursor. */
export function drainMail(agent: string): MailEvent[] {
	let names: string[] = [];
	try {
		names = readdirSync(mailDir(agent)).filter((n) => n.endsWith(".json")).sort();
	} catch {
		return [];
	}
	const mail: MailEvent[] = [];
	for (const file of names) {
		try {
			const raw = JSON.parse(readFileSync(join(mailDir(agent), file), "utf8")) as Partial<MailEvent>;
			if (raw.kind !== "idle" && raw.kind !== "ask") continue;
			mail.push({ file, kind: raw.kind, agent, text: raw.text, tool: raw.tool, detail: raw.detail });
		} catch {
			/* half-written mail: skip, it sorts last and flushes next drain */
		}
	}
	return mail;
}

// ── the model's view of the mailboxes ───────────────────────────────────────

/** How many mails the model has seen per worker (the mailbox is append-only). */
const seen = new Map<string, number>();

/** Workers the model is currently waiting for. */
const waiting = new Set<string>();

/** Mail the model has not seen yet. */
export function freshMail(agent: string): MailEvent[] {
	const mail = drainMail(agent);
	const from = seen.get(agent) ?? 0;
	seen.set(agent, mail.length);
	return mail.slice(from);
}

/** True while the model is blocked waiting for that worker. */
export const isWaiting = (agent: string): boolean => waiting.has(agent);

/** Mark a worker as awaited (the model is blocked on its next message). */
export const setWaiting = (agent: string, on: boolean): void => {
	if (on) waiting.add(agent);
	else waiting.delete(agent);
};

/** Forget a worker (killed): its mailbox state goes with it. */
export const forget = (agent: string): void => {
	seen.delete(agent);
	waiting.delete(agent);
};

// ── the dispatcher's wait ───────────────────────────────────────────────────

const waiters = new Map<string, ChildProcess>();

/**
 * Sleep until <agent> posts mail (or the bus dies), then wake. The wait is a
 * detached tmux child — pi's own event loop never blocks on it. If the child
 * dies without signal (bus down), the caller decides when to re-arm.
 */
export function armWaiter(agent: string, wake: () => void): void {
	if (waiters.has(agent)) return;
	const child = bus.waitFor(`mail:${agent}`);
	waiters.set(agent, child);
	child.once("exit", () => {
		waiters.delete(agent);
		wake();
	});
}
