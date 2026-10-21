import { WATCHER } from "../atlas/config.ts";

/**
 * The forge's control-plane switches. The data plane is files under
 * .factory/ (gitignored); the transport is the shared tmux socket.
 */
export const HEPHAESTUS = {
	/** The forge and the watcher share one bus: every session on it is a worker. */
	socket: WATCHER.socket,
	/** Model for spawned slaves (same vendor gap applies: reviewer ≠ implementer). */
	model: "openrouter/deepseek/deepseek-v4.1-flash",
	/** Tools a slave may not run until the dispatcher approves them. */
	guard: ["bash", "edit", "write"],
	/** Settle time after `tmux new-session` before the first send-keys (pi must boot). */
	pumpMs: 3000,
};
