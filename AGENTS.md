# AGENTS.md — working on zeus

This is the guide for agents and developers tweaking the repo. For what zeus
*does*, read README.md. Nothing here requires a build step: pi loads these
TypeScript files directly (jiti), so an edit is one `/reload` away.

## Mental model

Zeus is three daemons with strictly separated powers. **atlas** renders and
never computes. **athena** computes and never renders. **hestia** persists and
understands nothing of what it stores. Whoever has a power, only that one has it.

```
extensions/atlas/    TUI: bars, thinking panel, naming, notices
extensions/athena/   pricing + all cost math (types.ts: the BillRecord contract)
extensions/hestia/   the single session record (`zeus-data`) + its event API
extensions/hephaestus/  the forge: worker specs + the runner + the master⇄slave wire
skills/              plain pi skills
themes/              JSON themes
```

## The rules (keep these, break nothing else)

1. **One extension = one concern** in `extensions/<daemon>/`. Inside a daemon,
   **one file per concern** — don't grow a god-file, add a file.
2. **Widget/status keys are `<daemon>:*`** and must never collide
   (see `config.ts` → `KEY`).
3. **Persistence goes through hestia.** A daemon that needs durable state
   extends the `zeus-data` record with its own section — never a parallel
   record type. The daemon owns its section's *shape*; hestia stores it
   opaquely.
4. **Seed on `hestia:restored`, never `session_start`.** Hestia rebuilds the
   record inside `session_start`, then emits `hestia:restored` — that ordering
   is guaranteed no matter how pi ordered extension loading.
5. **All math lives in athena.** atlas reads athena's record and mirrors it.
   If you're formatting currency in atlas, fine; if you're multiplying tokens
   by a rate outside athena, wrong file.
6. **A command is for the human, a tool is for the model.** If the agent is
   supposed to do it, register a tool (`pi.registerTool`); if only the human
   does it, register a command (`pi.registerCommand`). The forge's verbs
   (spawn/wait/intervene/kill) are tools; the human keeps `/halt` and `/allow`.
7. Last write on the branch wins; everything is appends; nothing survives
   except through hestia.

## atlas — file map

| File | Owns |
|------|------|
| `config.ts` | Every switch, key, and tunable. Edit here first; it's the control panel. |
| `brand.ts` | Logo, `BAR_ROWS = 5`, bar dimensions. |
| `bar.ts` | Top bar rendering + the overlay/spacer trick (see gotchas). Exports `TOP_BAR_ROWS`. |
| `layout.ts` | Slot install/restore (`header`, `footer`, widgets, editor), footer line, `rightAlign`. |
| `context.ts` | Context-window dashboard (right column of the bar). `RIGHT_WIDTH = 33`. |
| `data.ts` | Skill/extension counts, pi update check, athena-record mirror into `state`. |
| `naming.ts` | Digest building + `pickName` (namer model call). |
| `notify.ts` | Self-clearing notices (`atlasNotify`) + busy spinner (`busyStart`/`clearBusy`). |
| `thinking.ts` | The Ctrl+T reasoning panel: buffer, wrap, scroll, overlay lifecycle. |
| `watcher.ts` | The Ctrl+F tmux agent panel: a **roster** of the sessions on the bus (hephaestus's `bus.ts` — atlas runs no `tmux` itself). Shares the right column with thinking stacked — thinking top, watcher docked above the footer (thinking re-mounts on watcher open/close since overlay options are static). Read-only — atlas never mutates the watcher; Ctrl+E opens the selected session in a new window of the user's own tmux, attached to the bus, so the master types into the worker's own pi. |
| `state.ts` | Module-level mutable state shared across atlas files. |
| `index.ts` | Wiring only: event handlers, commands, keybinding. No rendering. |

## hestia — the event API

The bus is synchronous, so events act as remote calls:

| Event | Meaning |
|-------|---------|
| `hestia:read { daemon, cb }` | `cb(section \| undefined)` — read your section |
| `hestia:write { daemon, data }` | merge + append + broadcast |
| `hestia:changed { daemon, data }` | broadcast after every write |
| `hestia:restored { daemons }` | after the `session_start` rebuild |

## The billing flow (the one flow worth memorizing)

```
message_end (usage present)
  → atlas emits athena:bill { usage, model }
  → athena prices it: cached upstream rates → catalog rates (refined by one
    OpenRouter endpoint fetch per model per session)
  → athena computes totals, writes via hestia:write { daemon: "athena" }
  → hestia:changed → atlas mirrors the record into the bar
```

`session_compact` bills with `usage: undefined` so the totals absorb the
compaction call itself. In print mode (`-p`), the async rate refine may not land
before pi exits — the catalog-rate record stands. That's expected.

## Naming flow

- Auto: first user message only (`input` handler guards with
  `state.namingInFlight` + `userMessageCount == 0`), by the namer model
  (`NAMER` in `config.ts`, `openrouter/free`).
- Manual: `/zeus-rename` — same `pickName`, wrapped in `busyStart` so the
  spinner above the editor runs exactly as long as the call.

## TUI tricks and hard-won gotchas (pi-TUI, v1.3.0)

These cost real time to learn. Don't re-derive them:

- **Pi has no pinned header.** Row 0 belongs to the scroll view. The top bar is
  a **non-capturing overlay** anchored top-left, plus a spacer in the real
  `header` slot tall enough that the transcript never slides under the bar.
- **A focusable overlay owns the keyboard** — its `handleInput` starves the
  editor. Keep UI panels `nonCapturing: true` and route keys through
  `ctx.ui.onTerminalInput` (extension listeners run *before* the focused
  component and may consume).
- **Mouse dispatch ignores `nonCapturing`** — wheel events still reach an
  overlay's `handleMouse`. Scroll the thinking panel this way.
- **`compositeOverlays` slices overlay lines from the top** (`slice(0, maxHeight)`),
  so a tail-following panel must render its bottom lines itself (that's why
  `thinkingLines` keeps the newest wrapped lines).
- **`registerShortcut` is skipped for keys pi has reserved** (`RESERVED_KEYBINDINGS_FOR_EXTENSION_CONFLICTS`).
  Ctrl+T is on that list — hence the `onTerminalInput` handler.
- **Watcher avoids Alt entirely** — pi reserves `alt+enter/q/up/v` and terminals steal more; watcher's Ctrl letters
  (`e f j k`) are unclaimed by pi's keybindings (taken: `c d z s p l o t n g x v r`).
  Watcher toggles Ctrl+F (roster open/close), Ctrl+J/K (move the cursor), Ctrl+E (open the selected session
  in a new window, attached). Nothing else: the roster is the whole panel.
- **Never scrape a pane's screen** — `tmux capture-pane` returns the whole TUI: pi's own chrome plus
  (outside the forge) atlas's bar. A pane on the forge socket is already chrome-free (`atlas/index.ts`
  skips the UI when `$TMUX` points at the watcher socket). The master's view of a worker is the wire
  (hephaestus mail) or the live pane (Ctrl+E). Capture only if that changes.
- **`registerMarkdownTransformer` returning `""`** is how atlas hides
  `assistant-thinking` from the transcript while the panel shows it.
- **Footer/header are real layout slots** — prefer them over overlays when the
  content is chrome that should push content, not float.

## Adding a daemon

1. `extensions/<name>/index.ts` with a default-exported `(pi: ExtensionAPI)`.
2. One concern, one name, widget keys `<name>:*`.
3. If it computes, it asks before it multiplies; if it persists, it gets a
   `zeus-data` section and seeds on `hestia:restored`.
4. Register it in `package.json` → `pi.extensions` (glob covers
   `extensions/*/index.ts` already).
5. Add it to the daemons tables in both this file and README.md.

## hephaestus — the forge

Worker specs, the batch runner, and the live wire to a fleet of slave pi panes.
It IS a loaded extension now: `index.ts` picks the session's role from where it
runs — inside a `zeus`-socket pane = slave (guard + mail reporter); anywhere
else = dispatcher (`/dispatch`, `/allow`, `/halt` + event waiters).

- `crew/*.md` — one machine-readable spec per worker (vision = implementer,
  ultron = reviewer). The YAML frontmatter is the contract the runner reads:
  `id` (the spec key, e.g. `agent.vision`), `model.primary` (implementer and
  reviewer must be **different vendors**), `tier`, `reports_to`, `tools`,
  `permissions`. The markdown body is the prompt. `spec.ts` is the only reader
  (`bun run extensions/hephaestus/spec.ts` self-checks it). A reviewer's reply
  must carry `verdict: approve|reject`; a `status: blocked|escalated` reply
  stops the loop instead of retrying.
- `run.ts` — `bun run extensions/hephaestus/run.ts "<task>" [--attempts N] [--implement-model M] [--review-model M] [--resume <dir>]`.
  Clean-tree guard → implement (tools from the pi-durable registry) → `git diff HEAD` → review (no tools, diff-only)
  → verdict gate. Crucially NOT `pi -p` subprocesses: the state machine is durable — transcripts, tool calls and
  submissions live in pi-durable's storage inside the run dir, every submit uses a stable requestId, so a killed run
  (kill -9 included) resumes exactly where it stopped via `--resume`. Rejects feed the reviewer's blocking reasons
  into the next attempt; the loop cap bounds spend. Models resolve via pi's `ModelRuntime` (auth.json + models.json).
  Artifacts under `.factory/runs/` (gitignored): `spec.yaml`, one diff + review per attempt, `usage.json`, final
  `status`.
- `config.ts` — the control plane: slave model, guarded tools, pump delay. The
  forge and the watcher share one bus (WATCHER.socket = `zeus`).
- `bus.ts` — **the only file in the repo that runs `tmux`**. One owner for the
  socket: `panes` (roster), `spawnSession`, `killSession`, `hasSession`,
  `sendKeys` (the only way in), `signal`/`waitFor` (the mail wake-up),
  `localServer` + `attachWindow` (a window on the user's own tmux, attached to
  the bus). Atlas's watcher imports it — the watcher is a view over the bus.
- `wire.ts` — the protocol on top of the bus. Downlink: `send-keys` (work is
  typed into the slave's editor). Uplink: mail files `.factory/mail/<agent>/*.json` plus a
  `tmux wait-for -S mail:<agent>` signal; the dispatcher waits on that with a
  DETACHED child, so an ask breaks any wait in milliseconds and pi's loop never
  blocks. `$TMUX` is `<socket>,<pid>,<pane>` — compare only the socket path.
- `guard.ts` — worker side: blocks guarded tools (`bash/edit/write`) until the
  dispatcher approves, posts `ask` mail, reports `idle` on every turn end.
  Approvals are TURN-BASED: block → the model ends its turn → the dispatcher
  sends `forge:allow <tool>` as a message → the retry passes. Agent specs must
  instruct workers to end their turn when blocked, not retry mid-turn.
  A permit covers exactly ONE call (a duplicate approval changes nothing), and
  a blocked turn's closing notice is NOT posted as `idle` — it is a stop, not an
  answer, and a stale notice would be read as one.
- `tools.ts` — **the model-facing surface**: `forge_dispatch`, `forge_wait`,
  `forge_intervene`, `forge_kill`. A slash command is a human affordance; a
  tool is what the model can call. `forge_wait` blocks until the worker's next
  mail and returns it in full (the model's own cursor over the append-only
  mailbox, so the notices and the model both see every message).
- `control.ts` — the human side: notices for what a worker said, a real
  `ctx.ui.confirm` dialog for what it needs (the verdict goes back over the
  wire as `forge:allow` / `forge:deny`, and the model is woken if it gave up
  waiting), plus the two commands a human keeps: `/halt`, `/allow`.
- The runner never merges. Verdicts are suggestions; the human is the gate
  that matters.
- Adding a worker: copy an agent spec, change `model:` and the body; the
  runner picks it up via its frontmatter.

## Verifying changes

```bash
bun build extensions/atlas/index.ts --target=node --external '@earendil-works/*' --outdir=/tmp/zeusbuild
```

There is no unit test suite. The `tsc` check (strict) currently passes with no
errors in the daemons — keep it that way. Quick check after edits:

```bash
cd /tmp/zeuscheck && npx tsc --noEmit -p tsconfig.json 2>&1 | rg zeus/extensions
```

The forge has a smoke test instead — it drives the real bus and a real worker
(it makes two cheap model calls, and cleans up after itself):

```bash
bun run extensions/hephaestus/smoke.ts            # bus + worker + guard
bun run extensions/hephaestus/smoke.ts --offline  # tmux mechanics only, no model
```

It covers the bus (spawn/list/type/kill), a worker's reply over the mail bus,
and the guard round trip: blocked → asked → approved → retried.

`ctx.ui.theme.fg(...)` only accepts semantic tokens (`accent`, `muted`,
`dim`, …) — never hex strings. If you need a colored value from data, type it
as a token union (see `ContextCategory` in `state.ts`), never as `string`.

## Package mechanics

`package.json` is a pi package manifest: `pi.extensions/skills/themes` control
what an install delivers (globs, relative to package root); the
`@earendil-works/*` packages are `peerDependencies: "*"` — pi-provided modules
must never be installed copies. The `pi-package` keyword lists it in the pi
gallery. `auth.json`, `sessions/`, `log.txt` and friends are gitignored.

## Known gaps

- None currently. The package installs from
  `git:github.com/The-Robin-Hood/zeus` (remote pushed, MIT LICENSE included).
