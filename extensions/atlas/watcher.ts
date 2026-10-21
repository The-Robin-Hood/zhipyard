/**
 * The watcher panel: a read-only view of the tmux agent watcher, toggled with Ctrl+F (WATCHER.placement:
 * left overlay or a below-editor widget).
 *
 * Atlas never mutates the watcher: it only looks. Every session on the dedicated
 * `tmux -L <socket>` socket belongs to the watcher, so the roster is one
 * `list-panes` call, and the selected agent's screen is a `capture-pane` tail
 * drawn with the same wrap-and-follow logic as the thinking panel.
 *
 * Geometry mirrors the thinking panel and shares the right column with it:
 * the watcher is docked above the footer at WATCHER.heightPct of the terminal —
 * alone or stacked under thinking, which shrinks by exactly `watcherOverlayRows()`
 * (index.ts re-mounts thinking when the watcher opens or closes). Stacked, the
 * panel always renders exactly that height (dashboard rows pad out), because
 * overlay margins are static per mount.
 *
 * Keys (only while the panel is open — see index.ts's global listener):
 *   Ctrl+F  rotation: closed → roster → feed → closed
 *   Ctrl+J/K  cursor down/up, or channel-surf feeds
 *   Ctrl+E  roster ⇄ feed
 *   PageUp/Down, Ctrl+Home/End, wheel  scroll the active feed
 *
 * Ctrl, not Alt: pi reserves several alt combos (alt+enter/q/up/v) and terminal
 * menus steal more. The ctrl letters here are unclaimed by pi's keybindings
 * (ctrl+c d z s p l o t n g x v r are taken).
 */
import type { ExtensionContext, Theme } from "@earendil-works/pi-coding-agent";
import { matchesKey, truncateToWidth, visibleWidth, wrapTextWithAnsi } from "@earendil-works/pi-tui";
import { execFile, spawnSync } from "node:child_process";
import { BAR_ROWS } from "./brand.ts";
import { WATCHER, KEY, THINKING } from "./config.ts";
import { atlasNotify } from "./notify.ts";
import { state, type WatcherEntry } from "./state.ts";

/** Rows the pinned top bar occupies: top border, bar rows, bottom border. */
const TOP_BAR_HEIGHT = BAR_ROWS + 2;

const padTo = (s: string, w: number): string => s + " ".repeat(Math.max(0, w - visibleWidth(s)));

/** One framed row: left border, padded content, right border. */
const frame = (theme: Theme, content: string, width: number): string => {
	const inner = Math.max(0, width - 2);
	return theme.fg("border", "│") + padTo(content, inner) + theme.fg("border", "│");
};

/** Top border carrying a title (and how far back the feed is scrolled). */
const topBorder = (theme: Theme, width: number, title: string): string => {
	const line = theme.fg("border", "╭") + theme.fg("muted", title) + theme.fg("border", "─".repeat(Math.max(0, width - title.length - 2)) + "╮");
	return truncateToWidth(line, width);
};

const WATCHER_FMT = "#{session_name}\t#{pane_dead}\t#{pane_current_command}";

function tmux(args: string[]): string {
	const out = spawnSync("tmux", ["-L", WATCHER.socket, ...args], { encoding: "utf8", maxBuffer: 8 * 1024 * 1024 });
	return out.status === 0 ? out.stdout : "";
}

/** Non-blocking tmux call — the 750ms refresh tick must never stall the input loop. */
function tmuxAsync(args: string[], done: (out: string) => void): void {
	execFile("tmux", ["-L", WATCHER.socket, ...args], { encoding: "utf8", maxBuffer: 8 * 1024 * 1024 }, (err, stdout) => done(err ? "" : stdout));
}

/** Wire format → roster rows, sorted. */
function parseWatcher(raw: string): WatcherEntry[] {
	const rows: WatcherEntry[] = [];
	const seen = new Set<string>();
	for (const line of raw.split("\n")) {
		const [name, dead, cmd] = line.split("\t");
		if (!name || seen.has(name)) continue;
		seen.add(name);
		const shell = !cmd || ["bash", "sh", "zsh", "fish", "tmux", "login", "su"].includes(cmd);
		rows.push({ name, dead: dead === "1", running: !shell });
	}
	return rows.sort((a, b) => a.name.localeCompare(b.name));
}

/** The watcher roster: every session on the watcher socket, one row per session. */
function listWatcher(): WatcherEntry[] {
	return parseWatcher(tmux(["list-panes", "-a", "-F", WATCHER_FMT]));
}

/** Live = a pane that hasn't exited (`pane_dead` corpses don't count). */
const liveAgents = (roster: WatcherEntry[]): WatcherEntry[] => roster.filter((r) => !r.dead);

/** Context of the open panel, so the refresh timer can self-close with a notice. */
let watcherCtx: ExtensionContext | undefined;

/** Pull a cursor onto the roster and resize the feed scroll to its fresh bound. */
function clamp(): void {
	const f = state.watcher;
	f.selected = Math.min(f.selected, Math.max(0, f.roster.length - 1));
	f.scroll = Math.min(f.scroll, f.maxScroll);
}

/** Dashboard body: cursor, life-dot, session name, right-aligned status. */
function dashboardBody(theme: Theme, inner: number): string[] {
	// The panel only opens when at least one live agent exists; the roster may
	// still contain dead panes (kept for inspection until refresh closes them out).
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
 * The whole panel: title border, dashboard rows or feed tail, bottom border.
 * `maxRows` caps the height (WATCHER.heightPct of the terminal in overlay mode,
 * WATCHER.belowRows in widget mode); `fill` pads the dashboard out to exactly
 * `maxRows` — required when stacked, since the overlay position is fixed per mount.
 */
function renderPanel(theme: Theme, width: number, maxRows: number, fill = false): string[] {
	const f = state.watcher;
	const inner = Math.max(1, width - 2);
	const title =
		f.mode === "feed"
			? ` watcher · ${f.roster[f.selected]?.name ?? "?"}${f.scroll > 0 ? ` ↑${f.scroll}` : ""} `
			: ` watcher · ${f.roster.length} agent${f.roster.length === 1 ? "" : "s"} `;

	if (f.mode === "feed") {
		const bodyRows = Math.max(1, maxRows - 2);
		const wrapped = f.feed ? wrapTextWithAnsi(f.feed.replace(/\n$/, ""), inner) : [];
		f.bodyRows = bodyRows;
		f.maxScroll = Math.max(0, wrapped.length - bodyRows);
		const scroll = Math.min(f.scroll, f.maxScroll);
		const end = Math.max(0, wrapped.length - scroll);
		const shown = wrapped.slice(Math.max(0, end - bodyRows), end);
		const body = shown.map((l) => frame(theme, " " + truncateToWidth(l, Math.max(0, inner - 1)), width));
		while (body.length < bodyRows) body.push(frame(theme, theme.fg("dim", " (empty pane) "), width));
		return [topBorder(theme, width, title), ...body, truncateToWidth(theme.fg("border", "╰" + "─".repeat(Math.max(0, width - 2)) + "╯"), width)];
	}

	const body = dashboardBody(theme, inner).slice(0, Math.max(0, maxRows - 2));
	if (fill) while (body.length < Math.max(0, maxRows - 2)) body.push(frame(theme, "", width));
	return [topBorder(theme, width, title), ...body.map((l) => frame(theme, l, width)), truncateToWidth(theme.fg("border", "╰" + "─".repeat(Math.max(0, width - 2)) + "╯"), width)];
}

/**
 * The watcher's height budget: WATCHER.heightPct of the terminal. The feed fills it;
 * the dashboard caps at it; thinking reserves exactly this much of the column
 * whenever the watcher is shown, stacked or not.
 */
export function watcherOverlayRows(): number {
	return Math.max(3, Math.floor(((state.termHeight || 24) * WATCHER.heightPct) / 100));
}

// ── data refresh ────────────────────────────────────────────────────────────

/** One refresh at a time; skip a tick if tmux hasn't answered the last one. */
let refreshing = false;

/** Re-read roster (and the open feed) async; render only when something changed. */
function refresh(): void {
	const f = state.watcher;
	if (f.mode === "closed" || refreshing) return;
	refreshing = true;
	tmuxAsync(["list-panes", "-a", "-F", WATCHER_FMT], (raw) => {
		refreshing = false;
		if (f.mode === "closed") return;
		const roster = parseWatcher(raw);
		if (!liveAgents(roster).length) {
			// Last agent gone: the watcher has nothing to show — close and say why.
			closeWatcherPanel();
			if (watcherCtx) atlasNotify(watcherCtx, "no live agents — watcher closed");
			return;
		}
		const agent = f.mode === "feed" ? roster[Math.min(f.selected, roster.length - 1)] : undefined;
		const finish = (feed: string): void => {
			if (JSON.stringify(roster) === JSON.stringify(f.roster) && feed === f.feed) return;
			f.roster = roster;
			f.feed = feed;
			clamp();
			state.tui?.requestRender();
		};
		if (agent) tmuxAsync(["capture-pane", "-t", agent.name, "-p", "-e", "-S", `-${WATCHER.feedLines}`], finish);
		else finish("");
	});
}

function stopTimer(): void {
	if (state.watcherTimer) clearInterval(state.watcherTimer);
	state.watcherTimer = undefined;
}

// ── the panel boundary: mode, overlay, widget ───────────────────────────────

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
 * dashboard to exactly that height so the column has no hole.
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
	f.mode = "dashboard";
	f.roster = roster;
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
				const scrollBy = (lines: number): void => {
					const f2 = state.watcher;
					if (f2.mode !== "feed") return;
					f2.scroll = Math.max(0, Math.min(f2.maxScroll, f2.scroll + lines));
					tui.requestRender();
				};
				return {
					render: (width: number): string[] => renderPanel(theme, width, rows, stacked),
					invalidate() {},
					handleMouse(event) {
						if (event.type !== "wheel" || !event.wheelDelta) return undefined;
						scrollBy(-event.wheelDelta);
						return { handled: true };
					},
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

// ── keys (routed from index.ts's global listener) ───────────────────────────

/**
 * Consume watcher keys. Ctrl-free Alt combos only, so the editor keeps every
 * text key; page keys are claimed only while a feed is shown.
 * `thinkingOpen` (from index.ts) decides the panel's split geometry.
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
		// Rotation: roster → feed → closed (open was handled above).
		if (f.mode === "feed") closeWatcherPanel();
		else {
			f.mode = "feed";
			f.scroll = 0;
			refresh();
		}
		state.tui?.requestRender();
		return true;
	}
	if (matchesKey(data, "ctrl+e")) {
		f.mode = f.mode === "feed" ? "dashboard" : "feed";
		f.scroll = 0;
		refresh();
		state.tui?.requestRender();
		return true;
	}
	const move = (step: number): boolean => {
		if (!f.roster.length) return true;
		f.selected = (f.selected + step + f.roster.length) % f.roster.length;
		f.scroll = 0;
		refresh(); // roster/feed refresh only; the cursor move itself needs its own frame
		state.tui?.requestRender();
		return true;
	};
	if (matchesKey(data, "ctrl+j")) return move(1);
	if (matchesKey(data, "ctrl+k")) return move(-1);
	if (f.mode === "feed") {
		const page = Math.max(1, f.bodyRows - 1);
		if (matchesKey(data, "pageUp") || matchesKey(data, "ctrl+pageUp")) {
			f.scroll = Math.min(f.maxScroll, f.scroll + page);
			state.tui?.requestRender();
			return true;
		}
		if (matchesKey(data, "pageDown") || matchesKey(data, "ctrl+pageDown")) {
			f.scroll = Math.max(0, f.scroll - page);
			state.tui?.requestRender();
			return true;
		}
		if (matchesKey(data, "ctrl+home")) {
			f.scroll = f.maxScroll;
			state.tui?.requestRender();
			return true;
		}
		if (matchesKey(data, "ctrl+end")) {
			f.scroll = 0;
			state.tui?.requestRender();
			return true;
		}
	}
	return false;
}
