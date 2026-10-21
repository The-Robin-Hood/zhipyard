/**
 * The watcher panel: the roster of the tmux sessions on the watcher socket,
 * toggled with Ctrl+F. Every session on the dedicated `tmux -L <socket>` socket
 * belongs to the watcher, so the roster is one `list-panes` call.
 *
 * Atlas never scrapes a pane's screen. The master's view of a worker is either
 * the wire (hephaestus's mail) or the live pane itself: Ctrl+E opens the
 * selected session in a new window of the user's own tmux, attached to the bus.
 * shortcut: no screen scraping, so the roster carries no transcript; upgrade
 * to a mail-backed preview if the roster ever needs to show what a worker said.
 *
 * Geometry mirrors the thinking panel and shares the right column with it: the
 * watcher is docked above the footer at WATCHER.heightPct — alone or stacked
 * under thinking, which shrinks by exactly `watcherOverlayRows()`. Stacked, the
 * panel always renders exactly that height (roster rows pad out), because
 * overlay margins are static per mount.
 *
 * Keys: Ctrl+F toggles the roster, Ctrl+E opens the selected session in a new
 * window, Ctrl+J/K move the cursor. Ctrl, not Alt: pi reserves several alt
 * combos and terminal menus steal more.
 */
import type { ExtensionContext, Theme } from "@earendil-works/pi-coding-agent";
import { matchesKey, truncateToWidth, visibleWidth } from "@earendil-works/pi-tui";
import { BAR_ROWS } from "./brand.ts";
import { WATCHER, KEY, THINKING } from "./config.ts";
import { atlasNotify } from "./notify.ts";
import { state, type WatcherEntry } from "./state.ts";
import * as bus from "../hephaestus/bus.ts";

/** Rows the pinned top bar occupies: top border, bar rows, bottom border. */
const TOP_BAR_HEIGHT = BAR_ROWS + 2;

const padTo = (s: string, w: number): string => s + " ".repeat(Math.max(0, w - visibleWidth(s)));

/** One framed row: left border, padded content, right border. */
const frame = (theme: Theme, content: string, width: number): string => {
	const inner = Math.max(0, width - 2);
	return theme.fg("border", "│") + padTo(content, inner) + theme.fg("border", "│");
};

/** Top border carrying a title. */
const topBorder = (theme: Theme, width: number, title: string): string => {
	const line =
		theme.fg("border", "╭") + theme.fg("muted", title) + theme.fg("border", "─".repeat(Math.max(0, width - title.length - 2)) + "╮");
	return truncateToWidth(line, width);
};

/** Bottom border, optionally carrying a key hint. */
const bottomBorder = (theme: Theme, width: number, hint: string): string => {
	const label = hint ? ` ${hint} ` : "";
	const fill = Math.max(0, width - 2 - label.length);
	return truncateToWidth(theme.fg("border", "╰") + theme.fg("muted", label) + theme.fg("border", "─".repeat(fill) + "╯"), width);
};

/** Wire format → roster rows, sorted. */
function parseWatcher(panes: bus.Pane[]): WatcherEntry[] {
	const rows: WatcherEntry[] = [];
	for (const p of panes) {
		const shell = !p.command || ["bash", "sh", "zsh", "fish", "tmux", "login", "su"].includes(p.command);
		rows.push({ name: p.session, dead: p.dead, running: !shell });
	}
	return rows.sort((a, b) => a.name.localeCompare(b.name));
}

/** The watcher roster: every session on the watcher socket, one row per session. */
function listWatcher(): WatcherEntry[] {
	return parseWatcher(bus.panes());
}

/** Live = a pane that hasn't exited (`pane_dead` corpses don't count). */
const liveAgents = (roster: WatcherEntry[]): WatcherEntry[] => roster.filter((r) => !r.dead);

/** Context of the open panel, so the refresh timer can self-close with a notice. */
let watcherCtx: ExtensionContext | undefined;

/** Roster rows the panel can show (borders eat two). */
function visibleRows(): number {
	return Math.max(1, (WATCHER.placement === "left" ? watcherOverlayRows() : WATCHER.belowRows) - 2);
}

/** Keep the cursor and the scroll window inside the roster. */
function clamp(): void {
	const f = state.watcher;
	f.selected = Math.min(f.selected, Math.max(0, f.roster.length - 1));
	const rows = visibleRows();
	f.top = Math.max(0, Math.min(f.top, Math.max(0, f.roster.length - rows)));
	if (f.selected < f.top) f.top = f.selected;
	if (f.selected >= f.top + rows) f.top = f.selected - rows + 1;
}

/** Dashboard body: cursor, life-dot, session name, right-aligned status. */
function rosterBody(theme: Theme, inner: number): string[] {
	// dead panes stay in the roster until the next refresh drops them
	return state.watcher.roster.map((r, i) => {
		const sel = i === state.watcher.selected;
		const prefix = sel ? theme.fg("accent", "›") : " ";
		const dot = theme.fg(r.dead ? "error" : r.running ? "success" : "muted", r.dead ? "✗" : r.running ? "●" : "○");
		const name = padTo(truncateToWidth(`${prefix} ${dot} ${r.name}`, Math.max(1, inner - 6)), Math.max(0, inner - 6));
		const tag = r.dead ? "dead" : r.running ? "run" : "idle";
		return `${name} ${theme.fg(r.dead ? "error" : r.running ? "success" : "muted", tag)}`;
	});
}

/**
 * The whole panel: title border, roster rows, bottom border with the key hint.
 * `maxRows` caps the height (WATCHER.heightPct of the terminal in overlay mode,
 * WATCHER.belowRows in widget mode); `fill` pads the roster out to exactly
 * `maxRows` — required when stacked, since the overlay position is fixed per mount.
 */
function renderPanel(theme: Theme, width: number, maxRows: number, fill = false): string[] {
	const f = state.watcher;
	const inner = Math.max(1, width - 2);
	const title = ` watcher · ${f.roster.length} agent${f.roster.length === 1 ? "" : "s"} `;
	const rows = Math.max(1, maxRows - 2);

	const all = rosterBody(theme, inner);
	f.top = Math.max(0, Math.min(f.top, Math.max(0, all.length - rows)));
	const body = all.slice(f.top, f.top + rows).map((l) => frame(theme, l, width));
	if (fill) while (body.length < rows) body.push(frame(theme, "", width));

	return [topBorder(theme, width, title), ...body, bottomBorder(theme, width, "ctrl+e attach")];
}

/**
 * The watcher's height budget: WATCHER.heightPct of the terminal. The roster
 * fills it; thinking reserves exactly this much of the column whenever the
 * watcher is shown, stacked or not.
 */
export function watcherOverlayRows(): number {
	return Math.max(3, Math.floor(((state.termHeight || 24) * WATCHER.heightPct) / 100));
}

// ── data refresh ──

/** One refresh at a time; skip a tick if tmux hasn't answered the last one. */
let refreshing = false;

/** Re-read the roster async; render only when something changed. */
function refresh(): void {
	const f = state.watcher;
	if (f.mode === "closed" || refreshing) return;
	refreshing = true;
	bus.panesAsync((panes) => {
		refreshing = false;
		if (f.mode === "closed") return;
		const roster = parseWatcher(panes);
		if (!liveAgents(roster).length) {
			// Last agent gone: the watcher has nothing to show — close and say why.
			closeWatcherPanel();
			if (watcherCtx) atlasNotify(watcherCtx, "no live agents — watcher closed");
			return;
		}
		if (JSON.stringify(roster) === JSON.stringify(f.roster)) return;
		f.roster = roster;
		clamp();
		state.tui?.requestRender();
	});
}

function stopTimer(): void {
	if (state.watcherTimer) clearInterval(state.watcherTimer);
	state.watcherTimer = undefined;
}

// ── the panel boundary: mode, overlay, widget ──

let closeOverlay: (() => void) | undefined;

/** True while the watcher panel shows anything (overlay or widget mode). */
export function watcherPanelOpen(): boolean {
	return state.watcher.mode !== "closed";
}

/** Mount the below-editor widget so widget mode can show the panel at all. */
export function mountWatcherWidget(ctx: ExtensionContext): void {
	if (!(WATCHER.enabled && WATCHER.placement === "below")) return;
	ctx.ui.setWidget(
		KEY.watcher,
		(_tui, theme) => ({
			render: (width: number) => (state.watcher.mode === "closed" ? [] : renderPanel(theme, Math.min(width, WATCHER.maxCols), WATCHER.belowRows)),
			invalidate() {},
		}),
		{ placement: "belowEditor" },
	);
}

/**
 * Open the panel (overlay mode mounts it and starts the timer). Always docked
 * above the footer at WATCHER.heightPct; `stacked` (thinking is open) pads the
 * roster to exactly that height so the column has no hole.
 */
export function openWatcher(ctx: ExtensionContext, stacked = false): void {
	const f = state.watcher;
	if (f.mode !== "closed") return;
	const roster = liveAgents(listWatcher());
	if (!roster.length) {
		atlasNotify(ctx, `no live agents on tmux -L ${WATCHER.socket}`);
		return;
	}
	watcherCtx = ctx;
	f.mode = "roster";
	f.roster = roster;
	f.selected = 0;
	f.top = 0;
	clamp();
	stopTimer();
	state.watcherTimer = setInterval(refresh, WATCHER.pollMs);
	if (WATCHER.placement !== "left") {
		state.tui?.requestRender();
		return;
	}
	const rows = watcherOverlayRows();
	void ctx.ui
		.custom<void>(
			(tui, theme, _keybindings, done) => {
				state.tui = tui;
				closeOverlay = () => done(undefined);
				return {
					render: (width: number): string[] => renderPanel(theme, width, rows, stacked),
					invalidate() {},
				};
			},
			{
				overlay: true,
				overlayOptions: {
					anchor: "bottom-right",
					width: THINKING.width,
					margin: { top: TOP_BAR_HEIGHT, bottom: THINKING.bottomReserve },
					maxHeight: "100%",
					nonCapturing: true,
					visible: (width: number, height: number) => {
						state.termHeight = height;
						state.watcher.visible = width >= WATCHER.minTermWidth;
						return state.watcher.visible;
					},
				},
			},
		)
		.catch(() => {
			closeOverlay = undefined;
		});
}

/** Close the panel and stop its refresh timer. */
export function closeWatcherPanel(): void {
	state.watcher.mode = "closed";
	stopTimer();
	closeOverlay?.();
	closeOverlay = undefined;
	watcherCtx = undefined;
}

// ── opening a session in its own window ──

/**
 * Open the selected session in a new window of the user's own tmux, attached
 * to the bus: a nested client, so the master can type into the worker's pi.
 */
function attachSelected(ctx: ExtensionContext): void {
	const target = state.watcher.roster[state.watcher.selected];
	if (!target) return;
	const error = bus.attachWindow(target.name);
	atlasNotify(ctx, error ?? `opened ${target.name} in a new window`);
}

// ── keys (routed from index.ts's global listener) ──

/**
 * Consume watcher keys. Alt combos are left alone so the editor keeps every
 * text key. `thinkingOpen` (from index.ts) decides the panel's split geometry.
 * Returns true when the key was eaten.
 */
export function watcherKey(ctx: ExtensionContext, data: string, thinkingOpen = false): boolean {
	const f = state.watcher;
	if (f.mode === "closed") {
		if (!(WATCHER.enabled && matchesKey(data, "ctrl+f"))) return false;
		openWatcher(ctx, thinkingOpen);
		return true;
	}
	if (state.watcher.visible === false && WATCHER.placement === "left") {
		// Panel mounted but invisible on a narrow terminal: Ctrl+F still closes.
		if (matchesKey(data, "ctrl+f")) {
			closeWatcherPanel();
			return true;
		}
		return false;
	}
	if (matchesKey(data, "ctrl+f")) {
		closeWatcherPanel();
		return true;
	}
	if (matchesKey(data, "ctrl+e")) {
		attachSelected(ctx);
		return true;
	}
	const move = (step: number): boolean => {
		if (!f.roster.length) return true;
		f.selected = (f.selected + step + f.roster.length) % f.roster.length;
		clamp();
		state.tui?.requestRender();
		return true;
	};
	if (matchesKey(data, "ctrl+j")) return move(1);
	if (matchesKey(data, "ctrl+k")) return move(-1);
	return false;
}
