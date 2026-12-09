# AGENTS.md — working on zhipyard

For agents and developers. The repo is **zhipyard**; **zeus** is its main extension (the layout and
metering — hence `zeus:*` widget keys, `/zeus-*` commands, `--minimal-zeus`). README.md says what the
factory *does*; this says how it works and how not to break it. Nothing here requires a build step:
pi loads the TypeScript directly (jiti), so an edit is one `/reload` away.

## What zhipyard is

A pi package: **four extensions** (`extensions/zeus/` — the skin and the metering;
`extensions/frontliner/` — the run posture; `extensions/inqloop/` — the ask tool;
`extensions/spawn/` — one child agent, resolved from a profile), one **skill** (`skills/handoff/`),
one **theme** (`themes/`).
The manifest is `package.json`: `pi.extensions` / `pi.skills` / `pi.themes` are globs relative to the
package root; the `pi-package` keyword lists it in pi's gallery; installs from
`git:github.com/The-Robin-Hood/zhipyard`.

The `@earendil-works/*` packages are `peerDependencies: "*"` — pi provides them at runtime. Never
install copies as dependencies.

## Mental model — three layers, strict

```
ui/* + helpers/*    render. Read state, format strings, compute NOTHING about money.
billing.ts          the only file that multiplies tokens by rates.
store.ts            persist. Merge sections into one record, append, rebuild. Understands nothing
                    of what it keeps.
```

`state.ts` is the shared mutable scratchpad between render passes. It is process memory: `/new`
reuses the process, so every flow must zero what it seeds (see `clearMirror`). `types.ts` is the
contract layer (type-only, importable from anywhere).

The division of labor is the invariant: **if you're multiplying by a rate outside `billing.ts`,
you're in the wrong file**. Formatting a price in `ui/` is fine; computing one is not.

## The flows

### Session lifecycle

```
session_start (handlers/session.ts)
  1. store.restore(ctx)  — FIRST, in every mode, before anything reads a section
  2. tui only after: counts, model, context, install layout, bind Ctrl+T
  3. clearMirror(), then applyRecord(readBill()) — idx the persisted record into the bar
  4. void checkUpdate()  — off the render path
```

`session_shutdown`: unbind hooks, clear notice/busy timers, close the thinking panel.
`session_compact`: bill with `usage: undefined` (below) and refresh the context dashboard.

### Billing (the one flow worth memorizing)

```
message_end with usage
  → handlers/billing.zMessageEnd
  → billing.priceRequest(pi, ctx, usage, modelRef)
      - snapshot = sumHistory(ctx)   rescan; each entry priced at its own model's rates
      - record = buildRecord(usage, model, snapshot)
      - store.writeSection(BILL_SECTION, record)   → pi.appendEntry("zeus-data", …)
  → ui/data.applyRecord(record) mirrors it into render state
  → refreshContext + requestRender
```

- A `message_end` **without** usage writes nothing (no zero records).
- **Compaction bills with `usage: undefined`** and prices nothing itself — the totals rescan absorbs
  the compaction call's cost by construction.
- **`totalCost` is a sum, never a re-price.** Each historical entry keeps the rates it ran under
  (`provider` + `model` ride every assistant message); computing the total as
  `apply(totals…, currentRates)` repriced the whole session at the latest model's rate, so the bar
  rewrote history on every model switch. Checked in `invariants.check.ts` case 6.
- **OpenRouter refinement:** the routed upstream rides every stream chunk
  (`provider_stream_event` → `captureHost`). First bill uses catalog rates, kicks off one
  `/endpoints` fetch per model id per process, and the landed rates rewrite the record in place —
  **reusing the original snapshot**, so a request persisting in between cannot double-count. Cache
  key is `modelId@host`.
- In print mode (`-p`) the refine may land after exit; the catalog-rate record stands. Expected.
- **A child's price is an estimate.** `captureHost` only sees the *parent's* stream, so a spawned
  child's upstream is never observed. `priceUsage` therefore prices a child's usage against the
  parent's last captured host, or at catalog rates when that host has no cached slot for the child's
  model. The refine cannot correct it either — a child disposes before any `/endpoints` fetch lands.
  The number is honest, not exact; do not try to fix it by routing child events through the parent,
  because that couples two sessions to save a rounding error.
- `resetBillingSession()` clears `host` at `session_start`: it is process memory and `/new` reuses
  the process, so without it a new session inherits the old one's routing.
- **Cache writes are billed at their own rate.** `rates.cache` is the *read* rate; `cacheWrite` is
  separate, because a write costs more than a read on every provider that bills it. The persisted
  field is `provider.cacheWriteCostPerM` (optional, so records written before it restore). The
  OpenRouter endpoints payload lists no write rate, so a refine inherits the catalog one — using 0
  there made every write free once a refine landed.
- **`sumHistory` prices each entry at its own model's rates**, looked up through
  `ctx.modelRegistry.getModelOfType` from the `provider`/`model` that ride every assistant message.

### Naming

First user message (`handlers/input.ts`, guarded by `namingInFlight` + a zero user-message count) or
`/zeus-rename` → `helpers/sessionName.generateSessionName`: digest the tail of user/assistant text,
ask the namer models (`SESSION_NAMER.models` in config), `pi.setSessionName`, notice, busy spinner
around the call.

**Naming is a fallback chain, not a single call.** Free OpenRouter models draw from a shared upstream
pool and 429 under load — measured at 1-in-6 and worse in bursts. The failure does not throw:
`complete()` returns `stopReason: "error"` with empty `content`, so a caller that only checks the
text sees an empty title and cannot say why. Each model is tried in order, an errored or empty reply
advances to the next, and only when all are exhausted does the user get a message
(`/zeus-rename` retries). Adding a model means measuring it on the *title* prompt: chat-capable is
not the same test (`inclusionai/ling-3.2-flash:free` answers "ok" and never produces a title).

### Thinking panel (`ui/thinking.ts`)

Reasoning streams through `message_update` (`thinking_delta`/`thinking_end`) into
`state.thinkingText` — an append buffer capped at the tail (`THINKING.maxChars`). The transcript
copy is suppressed by a markdown transformer in `handlers/thinking.ts`, so the panel is the only
view. `Ctrl+T` (a global input hook — pi reserves the shortcut for extensions) toggles a
non-capturing top-right overlay. The body renders through pi-tui's `Markdown` with the active
theme's `md*` tokens (via `getMarkdownTheme()`); a parse failure falls back to plain
`wrapTextWithAnsi` so a broken stream can never close the panel. Newest line wins; page keys through
the input hook (consumed only while visible), wheel through `handleMouse` to the tail of the buffer.
Scroll position clamps against content that shrinks (`setThinking` on `thinking_end` replaces the
streamed buffer).

## File map

### Root (`extensions/zeus/`)

| File | Owns |
|------|------|
| `index.ts` | Wiring only: event subscriptions, command/flag registration. No logic. |
| `config.ts` | Every switch and tunable. Edit here first. |
| `state.ts` | Module-level render state shared across files. |
| `types.ts` | `BillRecord`, `Usage`, `ModelRef`, `ContextCategory`. Type-only module. |
| `billing.ts` | All pricing math: rates, upstream refinement, totals. |
| `store.ts` | The `zeus-data` record: restore, read, merge-append. |
| `childSpend.ts` | Accrued child spend: the total, the shape `spawn` reports, `spendFromResult`. |
| `commands.ts` | `/zeus-view`, `/zeus-rename`, `/zeus-session`. |

### `handlers/` — one file per event family

| File | Owns |
|------|------|
| `session.ts` | `session_start` / `session_info_changed` / `session_compact` / `session_shutdown`. |
| `billing.ts` | `message_end` wiring, `modelRef`, the refine callback. |
| `childSpend.ts` | `tool_result` from `spawn` → the `child-spend` section → the header. |
| `input.ts` | `input` — the first-message naming trigger. |
| `model.ts` | `model_select` / `thinking_level_select` → footer state. |
| `thinking.ts` | Reasoning capture: deltas → buffer, run reset on `agent_start`, transcript suppression (markdown transformer). |

### `ui/`

| File | Owns |
|------|------|
| `layout.ts` | Install/restore for the whole layout. The switch board for `ZEUS.header/footer/minimal`. |
| `header.ts` | Top bar overlay: logo, session, version, counts, tokens, cost + context column. |
| `footer.ts` | Two-line footer; `BorderlessEditor` for the minimal layout. |
| `thinking.ts` | The Ctrl+T reasoning panel. |
| `data.ts` | Mirror only: persisted record → render state. No math. |
| `notifier.ts` | Self-clearing notices + busy spinner. Widget keys `zeus:*` (see `KEY` in config). |
| `spawn.ts` | Tool *renderer* for `spawn`'s result. The only renderer zeus registers. |

### `helpers/`

| File | Owns |
|------|------|
| `context.ts` | Context-window dashboard: char/4 estimates per category, scaled to `ctx.getContextUsage()`'s real total. Recomputed after every charged message. |
| `sessionName.ts` | Digest + namer model call. |
| `skillsExtns.ts` | Counts installed skills/extensions for the header. |
| `checkUpdate.ts` | npm release check for the header's update hint. Skipped with `PI_OFFLINE`. |
| `utils.ts` | `padTo`, `formatTokens`, `getUserMessageCount`. |

## Store contract

- **One** custom entry type: `RECORD_KEY = "zeus-data"`, appended to pi's own session file. No
  sidecar storage. (Spawn's `spawn-profiles.json` is not a store section: it is configuration, it
  outlives every session, and it belongs to the extension rather than to a conversation.)
- Sections are namespaced slices of one merged record; each write re-appends the whole merged
  object; `restore()` replays the branch and the **last** entry wins per section.
- `BILL_SECTION` is named `"athena"` — a historical name kept so sessions recorded before the
  merge restore their history. **Never rename it, never rename shapes already persisted.** New
  fields are fine; renamed fields orphans old sessions.
- `CHILD_SECTION` ("child-spend") holds what spawned children cost: a running total plus the last
  20 children. A child runs in its own session, so its usage is in no entry `sumHistory` scans, and
  the section is what the header's `+N <cost>` badge reads — the badge explains the jump in the bar.
- **Child spend also goes to pi, via `pi.appendUsage`.** The section alone left pi's footer total
  short of what the provider billed, so the two totals disagreed with nothing telling the user. A
  `usage` entry rides the branch like any other, which is exactly what `appendUsage` is for. It is a
  pi 1.8.0 API and the dev install pins 1.3.0, so the call site widens `pi` — drop the cast when
  `node_modules` catches up. `usage.cost.total` carries the child's cost and the split stays zero:
  spawn reports one number, and inventing a breakdown would claim precision it lacks.
- `UI_SECTION` ("iris") holds the skin's choices. The once-only "claim `ZEUS.theme`" marker is
  **not** here: it is a file, `zeus-theme-adopted` in the agent dir. A section spans one session, so
  the marker could not see its own earlier claim and zeus re-claimed a theme the user had reverted.
  "Once" has to outlive the session.
- A section's *shape* belongs to its consumer; `store.ts` stores it opaquely.

## Hard-won pi / pi-tui gotchas

These cost real time. Don't re-derive them.

- **Tool guidelines arrive as `toolGuidelines`, not `promptGuidelines`.** In `before_agent_start`,
  `systemPromptOptions.toolGuidelines` is the `name → bullets` map; `promptGuidelines` is a flat
  array pi leaves empty for extensions to append to. Reading only the latter drops **every** tool's
  "use X for Y" rule (`read`, `edit`, `write` included) without an error. A tool with
  `promptGuidelines` set can look wired-up and still be invisible to the model — confirm by dumping
  the `rules` section, not by reading the tool's registration.

- **Reserved keys:** `registerShortcut` silently skips keys pi has reserved (`Ctrl+T` is one). Bind
  global input hooks with `ctx.ui.onTerminalInput`; extension listeners run *before* the focused
  component and may consume (`{ consume: true }`) — take only page-style keys so the editor keeps
  typing and its own cursor motion.
- **Overlay geometry:** `render(width)` receives the overlay's *resolved* width — a `"37%"` string
  parses against the full terminal width, then clamps to margins. Margins shrink the available
  **height** too: claim exactly the same row count your margin math implies, or `maxHeight` will
  slice your overlay from the top and drop your bottom border.
- **Never truncate a Markdown-rendered line.** pi-tui's `Markdown` pads every rendered line to the
  width given, and `truncateToWidth` appends `...` whenever it actually cuts — truncating padded
  lines puts `...` on every row. Render at (content width − prefix width) instead and frame
  directly.
- **`visible(w, h)`** on overlay options receives the **full terminal** width/height, not the
  overlay's — that's how layout reacts to resizes.
- **`nonCapturing` overlays** don't take the keyboard from the editor; mouse events reach
  `handleMouse` regardless. Wheel scrolling a panel goes through `handleMouse`.
- **`compositeOverlays` slices overlay lines from the top** (`slice(0, maxHeight)`): a
  tail-following panel must render exactly `bodyRows` lines and its own bottom border.
- **Focusable overlays own the keyboard** — keep panels `nonCapturing: true` unless they must
  capture.
- **Version-gap trap:** dev `node_modules` may hold an older pi-tui than the running pi bundles
  (seen: 1.3.0 dev vs 1.5.0 runtime). Settle UI behavior questions against the **bundled** version
  (`$(npm root -g)/@earendil-works/pi-coding-agent/node_modules/@earendil-works/pi-tui`), not the
  local install.
- **`renderResult` and the 10-line clip:** pi's fallback renderer shows a collapsed result's first
  `FALLBACK_PREVIEW_LINES` (10) lines. A footer appended to a tool's text therefore vanishes behind a
  longer answer — that is why `spawn`'s cost looked missing. zeus registers a tool renderer
  (`pi.registerToolRenderer`) that owns the footer's placement, and it draws the footer **first**:
  drawing it last, after the answer, is the obvious fix and changes nothing, because the clip takes
  the *top* 10 lines. Verify with a >10-line answer, not a short one. A resolver receives `toolName`
  and `next()`: claim only your tool and hand everything else straight back, or you redraw tools you
  do not own. `contentText` must flatten every text block, not read `content[0]`. The renderer strips
  the tool's own footer by its **marker** (`— spawn `), never by comparing text: the identity line is
  rebuilt from `details` and may disagree with what the tool wrote, and comparing it drew the footer
  twice.
- **Theme tokens only:** `ctx.ui.theme.fg(...)` accepts semantic tokens (`accent`, `muted`, `dim`, …)
  — never hex. Colors derived from data must be typed as token unions (see `ContextCategory` in
  `types.ts`), never `string`.
- **Modes:** billing runs in every mode; anything visual guards `ctx.mode !== "tui"` and bails.

## Parking lot — synths (removed, not lost)

`extensions/synths/` was a loader (`synth.ts`, 233 lines) plus a precheck (`synth.check.ts`)
validating two persona specs, **vision** (orchestrator) and **ultron** (contained adversarial
critic). It was removed in favour of nothing: dispatch, roster and escalation were never built,
nothing read `currentSynths()`/`synthsOk()`, and the specs named tools that exist nowhere
(`forge_dispatch`, `forge_wait`, `forge_ask`, `synth_roster`). Philosophical gap in one file —
a loader for a runtime that does not exist.

Recover it with `git show <sha>:extensions/synths/synth.ts`; the removal commit is the one that
deleted this section's predecessor. **Do not re-add the loader** unless dispatch is being built in
the same change. The parts still worth reading before designing delegation:

- vision's tool list (`read, find, grep, ls, forge_dispatch, forge_wait`) — the dispatch interface,
  written down before the runtime.
- The `reports_to` / `escalates_to` routing graph, validated cross-file at load time.
- The `reply` envelope (`status: done | in_progress | blocked | escalated`) — the parent's rule
  that a `blocked` or `escalated` reply stops the run instead of retrying.
- ultron's guardrail set: adversary confined to a sandbox, no secrets, kill switch on any attempt
  to widen its own access. Relevant the day something runs unattended.

## Spawn (`extensions/spawn/`)

One foreground child agent per call, resolved from a **profile** — no model chosen at run time. It
is a dispatcher, not a runtime: no background runs, no status files, no retention, no resume.
Anything that must outlive the parent turn is out of scope on purpose.

```
profiles.ts   the switchboard. `SPAWN.profiles[kind]` = { model, thinking, mode, tools, description }
profiles.check.ts  the resolver's contract: loud miss, ceiling, rot-warning
tool.ts       `spawn({ kind, task })` — createAgentSession, prompt, dispose
childMode.ts  the env var carrying the kind's mode into the child's frontliner
commands.ts   `/spawn-profiles` — the reader *and* the editor
overrides.ts  the persisted table: `spawn-profiles.json` under the agent dir
picker.ts     the model picker (filter + price) and the plain option picker
```

**Resolution is a lookup with a deliberate miss.** `kind` → profile → `default` profile → parent
model. An unknown `kind` is an *error naming the configured kinds*, never a silent fall-through: a
typo must not quietly downgrade a `review` to general work on whatever model the parent was using.
`model: "inherit"` is written explicitly; inheritance is never what happens by accident.

**The kind is a schema enum**, built from the profile table at load. The model cannot invent a kind,
the schema documents the choices, and the unknown-kind error path stops being reachable.

**Two files, one table, and `profiles.ts` becomes a seed.** `profiles.ts` ships the default table.
The first load with no `spawn-profiles.json` (agent dir: `PI_CODING_AGENT_DIR`, else
`~/.config/agent`) writes that table to the JSON **whole**, and from then on the JSON is the table.
`effectiveProfiles()` is what every consumer reads — the resolver, the schema, the diagnostics.

**So editing `profiles.ts` after the first run does nothing.** It is a seed, not a live config. That
is the deliberate trade: one file you hand-edit beats two that disagree. `reset` deletes the JSON,
so the seed applies again. A field the JSON omits still falls back to `profiles.ts`, which makes a
hand-edit that drops a line recoverable without a reset.

**The file is untrusted input.** `readOverrides` drops unknown fields and invalid values (a thinking
level that is not in `THINKING`, a mode not in `MODES`). A corrupt file is *reported and never
overwritten* — it may be a hand-edit with a typo, and silently replacing it would lose the edit — and
the seed applies in the meantime, so a config file that does not parse never takes `spawn` down.

**Loaded before the tool is registered.** `loadOverrides` runs first in `index.ts` because the kind
enum is built from the table at registration; a kind that exists only in the JSON has to be in the
table before that build. An edit made through the command re-applies the file onto a clean table, so
it takes effect on the next `spawn`, no reload.

**A kind created mid-session is not in the schema enum.** The enum is built once at registration, so
a kind present only in the file resolves but cannot be *requested* by the model. That is the
intended trade — the enum is what stops the model inventing kinds. Adding a kind means writing it
into the JSON (a `description` is enough) and `/reload`.

**Thinking is bounded**, `SPAWN.thinkingCeiling`, because a level the model rejects fails at request
time deep inside a run. Clamped at resolve, warned at validation.

**Model names rot.** `validateProfiles` runs on every `session_start` against
`ctx.modelRegistry.getAll()`: an unknown model is a *warning* naming the fallback, an undescribed
profile is an *error* (the model cannot pick an undescribed kind). Same shape as the old synth
diagnostics.

**Editing a profile: the JSON is the one that works.** A change made through `/spawn-profiles` is
written to the file and takes effect on the next `spawn` in **every** session, not just this one. If
it seems ignored, the file was not writable — the command says so. A change to `profiles.ts` is
invisible once the JSON exists: the seed was already written. Reset, then edit the seed.

**Mode inheritance is one line, in frontliner.** A child is a fresh process with its own frontliner
runtime, so its router runs from scratch. The kind's `mode` travels as `ZHIPYARD_CHILD_MODE`, and
`frontliner/state.ts` seeds `modeState.pinned` from it at module load. That is the *same* pin
`/frontliner-mode` sets — inheritance is a pre-seeded pin, not a second routing path. Do not add a
`mode` option to `createAgentSession`; there is none, and inventing a parallel path is how the two
disagree.

**Roster trap:** `spawn` must be in `ROSTER.keep` in `extensions/frontliner/config.ts` or frontliner
drops it and the model never sees it. Same for any tool added later.

## InqLoop (`extensions/inqloop/`)

The model's way to put a form to the user instead of guessing: single-select, multiselect, several
questions as tabs, and a "Type something" row on any question so an option list never traps them.
A **tool** named `inqloop`, not a command — the agent decides when to ask.

- `index.ts` registers the tool and owns the schema. Registered in **every** mode: `pi` can load a
  package headless and interactive in one process, so registration is not a mode decision. Outside
  `tui` the call returns a sentence telling the model to ask in prose and continue.
- `ui.ts` is the component, handed to `ctx.ui.custom()`. ↑↓ move, Enter answers (multiselect:
  confirms and advances), Space toggles, Tab/←→ hops tabs. Renders into the resolved width; the two
  border rules are the only full-width lines, so no line is ever padded or truncated.
- `form.ts` is shape and defaults (`normalize`, `summarize`). `config.ts` holds the tunables and the
  per-call limits.

**The roster trap:** frontliner's `ROSTER.own` drops any tool it does not name, so `inqloop` must be
in `ROSTER.keep` in `extensions/frontliner/config.ts` or the model never sees it. Its guidelines ride
the tool-guideline path described under the gotchas below — check them there, not in `index.ts`.

## Frontliner (`extensions/frontliner/`)

The run posture, independent of zeus: it owns the **tool roster**, the **system prompt**, and the
**call gates**.

- `roster.ts` replaces pi's active tools with its own list on `session_start` — deterministic;
  whatever a package or flag loaded first is dropped.
- `prompt/` builds the system prompt as **sections** on every `before_agent_start`, so a mode
  switch patches sections instead of replacing the prompt (pi diffs them). Modes: chat (default),
  planning, coding, tools, research, writing; `actions` is an extra *layer* attached by mode or by
  signals (side effects / irreversible / untrusted content with the ability to act). Routing is
  pin first (`/frontliner-mode`), keyword heuristic second — no model in the loop. Every decision
  carries a reason and is emitted as a `frontliner:mode` event; zeus's footer mirrors it
  (`zeus/handlers/mode.ts` — dynamic import; frontliner is a sibling, not a dependency).
- `gates.ts` is the guard, two tiers: a static deny list decided in code (never delegated to the
  classifier, never cleared by it) and a classifier judging one question — `reversible` — for
  everything else. `serves_task` was removed: it only ever added a prompt, so every reversible step
  was interrupted for looking off-task. The purpose is to stop dangerous code, not to audit intent.
  That question is asked *informed*: the run's opening request rides the classifier state as
  `task` (`state.ts` `captureIntent`, from the `input` hook — not `agent_end`, which an aborted run
  never fires), because `reversible` over a bare command string cannot tell a step of a larger
  irreversible task from a passing `mv`. The digest is capped at 400 chars and omitted when empty —
  transcript or "" in that field are both wrong for different reasons. Do not add a "does it change
  the system" question in front of `reversible`: mutation is already inside its two buckets, and
  file writes are decided by path arithmetic in code, never by the model.
  Every failure mode fails closed; in `-p` a clearly reversible call runs logged instead of asking
  nobody. `approved` caches one user yes per command/path, cleared at `session_start` — a yes is
  about one call in one run, not a standing permission. The guard toggle and the mode pin reset
  there for the same reason: turn the guard off once and /new must not stay unguarded.

Commands: `/frontliner` (status), `/frontliner-mode` (pin/auto), `/frontliner-guard` (toggle the
whole guard for this run — process memory, re-seeded from `FRONTLINER.guard` on start).

## Adding things

- **A handler:** new file in `handlers/`, one event family, wire it in `index.ts`, guard mode for
  anything visual.
- **A UI piece:** one file in `ui/`, installed via `layout.ts`, uninstalled in
  `restoreDefaultLayout` (idempotent — toggling `/zeus-view` runs both directions at runtime).
- **A command:** human affordances go in `commands.ts` (`pi.registerCommand`). If the *agent* should
  invoke it, it's a tool (`pi.registerTool`), not a command — `extensions/inqloop/` is the worked
  example, including how a tool declares itself to the model (`description`, `promptSnippet`,
  `promptGuidelines`).
- **A tunable:** `config.ts`. Nothing else holds switches.

## Verifying changes

```bash
# types — the repo has no tsconfig; check the touched files + their importers
bun x tsc --noEmit --strict --target es2022 --module esnext --moduleResolution bundler \
  --allowImportingTsExtensions --skipLibCheck extensions/zeus/index.ts

# build
bun build extensions/zeus/index.ts --target=node --external '@earendil-works/*' --outdir=/tmp/zeusbuild

# checks — no framework, plain assertions, exit non-zero on failure
bun extensions/frontliner/paths.check.ts
bun extensions/spawn/profiles.check.ts
bun extensions/zeus/invariants.check.ts
bun extensions/zeus/checks/childSpend.check.ts
```

`invariants.check.ts` pins the constraints that would otherwise live only in a comment and break
silently: the frozen persisted section names, `toolGuidelines` reaching the rules section, signal
escalation, and a personality being unable to claim authority. When you find a comment that says
"must" or "never", that file is where it gets a test — verify a new case fails before the fix and
passes after, or it is testing nothing.

No unit test suite; `-p` (print mode) is the smoke test for billing without a TUI. Manual pass after
edits: `/reload` in a running pi → `/zeus-view` twice (restore must be idempotent) → send one
message → `/zeus-session` — totals must match pi's own spend, then `Ctrl+T` shows styled reasoning.

## Known gaps

- None currently.
