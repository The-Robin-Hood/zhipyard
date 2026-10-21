/**
 * The bus: every tmux operation the forge performs, in one place. The
 * dispatcher asks it to spawn, kill, signal and wait; atlas's watcher asks it
 * for the roster and for the window it attaches from. Nothing else in the repo
 * runs `tmux` directly.
 *
 * Two servers are in play: the *bus* (the dedicated socket every worker lives
 * on) and the *local* server (the user's own tmux, where the dispatcher runs).
 * A window opened on the local server attaches back to the bus.
 */
import { execFile, spawn, spawnSync, type ChildProcess } from "node:child_process";
import { WATCHER } from "../atlas/config.ts";

/** The bus socket: every session on it is a worker. */
export const SOCKET = WATCHER.socket;
const socket = SOCKET;

/** Run a command on the bus; "" when it fails. */
export function run(args: string[]): string {
	const out = spawnSync("tmux", ["-L", socket, ...args], { encoding: "utf8", maxBuffer: 8 * 1024 * 1024 });
	return out.status === 0 ? out.stdout : "";
}

/** Run a command on the bus without blocking the caller's loop. */
export function runAsync(args: string[], done: (out: string) => void): void {
	execFile("tmux", ["-L", socket, ...args], { encoding: "utf8", maxBuffer: 8 * 1024 * 1024 }, (err, stdout) => done(err ? "" : stdout));
}

/** Run a command on the bus; true when it succeeded. */
export function ok(args: string[]): boolean {
	return spawnSync("tmux", ["-L", socket, ...args], { encoding: "utf8" }).status === 0;
}

/** One pane on the bus. */
export interface Pane {
	/** Session name — the worker's address. */
	session: string;
	/** The pane's foreground command ("" for a shell). */
	command: string;
	/** True when the pane's process is gone. */
	dead: boolean;
}

const PANE_FMT = "#{session_name}\t#{pane_dead}\t#{pane_current_command}";

const parsePanes = (raw: string): Pane[] => {
	const rows: Pane[] = [];
	const seen = new Set<string>();
	for (const line of raw.split("\n")) {
		const [session, dead, command] = line.split("\t");
		if (!session || seen.has(session)) continue;
		seen.add(session);
		rows.push({ session, command: command ?? "", dead: dead === "1" });
	}
	return rows;
};

/** Every pane on the bus, one row per session. */
export function panes(): Pane[] {
	return parsePanes(run(["list-panes", "-a", "-F", PANE_FMT]));
}

/** The same, off the caller's thread (the roster refresh must not stall the UI). */
export function panesAsync(done: (rows: Pane[]) => void): void {
	runAsync(["list-panes", "-a", "-F", PANE_FMT], (raw) => done(parsePanes(raw)));
}

/** Spawn a worker session on the bus, detached, running `command`. */
export function spawnSession(name: string, cwd: string, command: string[]): boolean {
	if (!ok(["new-session", "-d", "-s", name, "-c", cwd, ...command])) return false;
	// no status line: the worker's TUI gets the whole pane, and the view the
	// master opens on Ctrl+E shows the worker, not tmux chrome
	ok(["set-option", "-w", "-t", name, "status", "off"]);
	return true;
}

/** Kill a worker session. */
export function killSession(name: string): boolean {
	return ok(["kill-session", "-t", name]);
}

/** True when the session is still on the bus. */
export function hasSession(name: string): boolean {
	return ok(["has-session", "-t", name]);
}

/** Type text into the session's editor and press enter — the only way in. */
export function sendKeys(name: string, text: string): boolean {
	return ok(["send-keys", "-t", name, "-l", "--", text]) && ok(["send-keys", "-t", name, "Enter"]);
}

/** Raise a bus signal (the mail wake-up). */
export function signal(name: string): void {
	spawnSync("tmux", ["-L", socket, "wait-for", "-S", name]);
}

/** A detached waiter for a bus signal: it never blocks the caller's event loop. */
export function waitFor(name: string): ChildProcess {
	const child = spawn("tmux", ["-L", socket, "wait-for", name], { stdio: "ignore" });
	child.unref();
	return child;
}

/** This pane's own bus session name — a worker's address to itself. */
export function selfName(): string {
	const pane = process.env.TMUX_PANE;
	if (!pane) return "";
	return run(["display-message", "-p", "-t", pane, "#{session_name}"]).trim();
}

/** The user's own tmux server (not the bus): socket path + session name. */
export function localServer(): { socket: string; session: string } | undefined {
	// $TMUX is "<socket>,<pid>,<pane>" — compare only the socket path.
	const sock = (process.env.TMUX ?? "").split(",")[0];
	if (!sock) return undefined;
	const out = spawnSync("tmux", ["display-message", "-p", "#{session_name}"], { encoding: "utf8" });
	if (out.status !== 0) return undefined;
	return { socket: sock, session: out.stdout.trim() };
}

/**
 * Open a bus session in a new window of the user's own tmux server, attached:
 * a nested `tmux -L <bus> attach` client, so the dispatcher can type into the
 * worker's pi. Returns an error message when it could not be done.
 */
export function attachWindow(name: string): string | undefined {
	const local = localServer();
	if (!local) return `no tmux around — run: tmux -L ${socket} attach -t ${name}`;
	const onBus = local.socket.endsWith(`/${socket}`);
	const args = onBus
		? ["-L", socket, "new-window", "-t", `${name}:`, "-n", name]
		: ["new-window", "-t", `${local.session}:`, "-n", name, `tmux -L ${socket} attach-session -t ${name}`];
	return spawnSync("tmux", args, { encoding: "utf8" }).status === 0 ? undefined : `tmux refused the window for ${name}`;
}
