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
- **Compaction bills with `usage: undefined`** — the totals rescan absorbs the compaction call's
  cost by construction.
- **`totalCost` is a sum, never a re-price.** Each historical entry keeps the rates it ran under
  (`provider` + `model` ride every assistant message). Checked in `invariants.check.ts` case 6.
- **OpenRouter refinement:** the routed upstream rides every stream chunk
  (`provider_stream_event` → `captureHost`). First bill uses catalog rates and kicks off one
  `/endpoints` fetch per model id per process; the landed rates rewrite the record in place and
  adjust `totalCost` by the delta of the request being refined (`total − cost + refinedCost`), not
  by a rescan — a request persisting during the fetch must not double-count. Cache key
  `modelId@host`. In `-p` the refine may land after exit; the catalog-rate record stands.
- **A child's price is an estimate.** `captureHost` sees only the parent's stream, so `priceUsage`
  prices a child at the parent's last captured host or catalog rates, and the refine cannot reach
  it. Honest, not exact — do not route child events through the parent for it.
- `resetBillingSession()` clears `host` at `session_start` (process memory survives `/new`).
- **Cache writes bill at their own rate.** `rates.cache` is the read rate; `cacheWrite` is separate.
  Persisted as `provider.cacheWriteCostPerM` (optional, old records still restore). The endpoints
  payload has no write rate, so a refine inherits the catalog one — zeroing it made writes free.
- **`sumHistory` prices each entry at its own model's rates**, via
  `ctx.modelRegistry.getModelOfType` from the `provider`/`model` on each assistant message.

### Naming

First user message (`handlers/input.ts`, guarded by `namingInFlight` + zero user-message count) or
`/zeus-rename` → `helpers/sessionName.generateSessionName`: digest the tail of user/assistant text,
ask the namer models (`SESSION_NAMER.models`), `pi.setSessionName`, notice, busy spinner.

**Naming is a fallback chain, not a single call.** Free OpenRouter models 429 under load; the
failure arrives as `stopReason: "error"` with empty content, not a throw. Each model is tried in
order, an errored or empty reply advances, and only exhaustion reports to the user. Adding a model
means measuring it on the *title* prompt — chat-capable is not the same test.

### Thinking panel (`ui/thinking.ts`)

Reasoning streams through `message_update` into `state.thinkingText` (append buffer, tail capped
at `THINKING.maxChars`); the transcript copy is suppressed by a markdown transformer in
`handlers/thinking.ts`. `Ctrl+T` toggles a non-capturing top-right overlay (a global input hook —
pi reserves the shortcut for extensions), rendered through pi-tui's `Markdown` with
`getMarkdownTheme()`; a parse failure falls back to `wrapTextWithAnsi` so a broken stream cannot
close the panel. Newest line wins; page keys via the input hook, wheel via `handleMouse`. Scroll
clamps against content that shrinks.

## File map

### `extensions/zeus/`

| File | Owns |
|------|------|
| `index.ts` | Wiring only: event subscriptions, command/flag registration. No logic. |
| `config.ts` | Every switch and tunable. Edit here first. |
| `state.ts` | Module-level render state shared across files. |
| `types.ts` | `BillRecord`, `Usage`, `ModelRef`, `ContextCategory`. Type-only module. |
| `billing.ts` | All pricing math: rates, upstream refinement, totals, `priceUsage`. |
| `store.ts` | The `zeus-data` record: restore, read, merge-append. |
| `childSpend.ts` | Accrued child spend: the total, the shape `spawn` reports, `spendFromResult`. |
| `commands.ts` | `/zeus-view`, `/zeus-rename`, `/zeus-session`. |
| `handlers/` | One file per event family: `session`, `billing`, `childSpend`, `input`, `model`, `thinking`. |
| `ui/` | `layout` (switch board), `header`, `footer` (+ `BorderlessEditor`), `thinking`, `data` (mirror only, no math), `notifier`, `spawn` (the only tool renderer zeus registers). |
| `helpers/` | `context` (char/4 dashboard scaled to the real total), `sessionName`, `skillsExtns`, `checkUpdate` (skipped with `PI_OFFLINE`), `utils`. |

### `extensions/frontliner/`

`roster.ts` replaces the active tools with `ROSTER.keep` on `session_start` — deterministic.
`prompt/` builds the system prompt as sections per `before_agent_start` so a mode switch patches
sections; modes are chat (default), planning, coding, tools, research, writing, with `actions` as a
layer attached by signals. Routing is pin (`/frontliner-mode`) first, keyword heuristic second — no
model in the loop. Decisions carry a reason and emit `frontliner:mode`; zeus's footer mirrors it
(`zeus/handlers/mode.ts` — dynamic import; frontliner is a sibling, not a dependency).

`gates.ts` is the guard, two tiers: a static deny list decided in code, then a classifier judging
one question, `reversible`. `serves_task` was removed (it only ever added prompts). The run's
opening request rides the classifier state as `task` (`captureIntent` from `input`, not `agent_end`
— an aborted run never fires it), capped at 400 chars and omitted when empty. Do not add a
"does it change the system" question in front of `reversible`; writes are decided by path
arithmetic in code. Every failure fails closed; in `-p` a clearly reversible call runs logged
instead of asking nobody. `approved` caches one yes per command/path, cleared at `session_start`.
`/frontliner` (status), `/frontliner-mode`, `/frontliner-guard`.

## Store contract

- **One** custom entry type: `RECORD_KEY = "zeus-data"`, appended to pi's own session file. No
  sidecar storage. (`spawn-profiles.json` is configuration, not a store section.)
- Sections are namespaced slices of one merged record; each write re-appends the whole merged
  object; `restore()` replays the branch and the **last** entry wins per section.
- `BILL_SECTION` is named `"athena"` — historical, kept so old sessions restore. **Never rename it
  or any persisted field.** New fields are fine.
- `CHILD_SECTION` ("child-spend") holds a running total plus the last 20 children. **Child spend
  also goes to pi via `pi.appendUsage`** (pi 1.8.0; the dev install pins an older `.d.ts`, hence
  the widening cast in `handlers/childSpend.ts` — drop when `node_modules` catches up).
  `usage.cost.total` carries the cost; the split stays zero.
- `UI_SECTION` ("iris") holds the skin's choices. The once-only theme marker is a file
  (`zeus-theme-adopted` in the agent dir) because "once" outlives a session.
- A section's *shape* belongs to its consumer; `store.ts` stores it opaquely.

## Hard-won pi / pi-tui gotchas

- **Tool guidelines arrive as `toolGuidelines`, not `promptGuidelines`.** Reading only the latter
  drops every tool's "use X for Y" rule silently. Confirm by dumping the `rules` section.
- **Reserved keys:** `registerShortcut` silently skips pi-reserved keys (`Ctrl+T`). Use
  `ctx.ui.onTerminalInput` and consume only page-style keys so the editor keeps typing.
- **Overlay geometry:** `render(width)` gets the overlay's resolved width; margins shrink the
  available height too — claim exactly the row count your margin math implies or `maxHeight` slices
  your bottom border. `visible(w, h)` gets the *full terminal* size. `compositeOverlays` slices from
  the top, so a tail-following panel renders exactly `bodyRows` lines and its own bottom border.
  Keep overlays `nonCapturing` unless they must own the keyboard; wheel goes through `handleMouse`.
- **Never truncate a Markdown-rendered line.** pi-tui pads every line; `truncateToWidth` appends
  `...` when it cuts. Render at (content width − prefix) and frame directly.
- **Version-gap trap:** settle UI behavior against the bundled pi-tui
  (`$(npm root -g)/@earendil-works/pi-coding-agent/node_modules/@earendil-works/pi-tui`), not the
  local install.
- **`renderResult` and the 10-line clip:** pi shows a collapsed result's top 10 lines, so a footer
  drawn last vanishes behind a long answer. `ui/spawn.ts` draws the footer **first**, claims only
  `spawn` (resolve `next()` everything else), flattens all text blocks, and strips the tool's own
  footer by its marker (`— spawn `) — never by comparing text.
- **Theme tokens only:** `theme.fg(...)` takes semantic tokens, never hex; data-derived colors are
  typed as token unions (`ContextCategory` in `types.ts`).
- **Modes:** billing runs in every mode; anything visual guards `ctx.mode !== "tui"` and bails.

## Spawn (`extensions/spawn/`)

One foreground child agent per call, resolved from a **profile** — no model chosen at run time. A
dispatcher, not a runtime: no background runs, no status files, no retention, no resume.

- `profiles.ts` is the **seed**, not the live config. The first load without `spawn-profiles.json`
  (agent dir: `PI_CODING_AGENT_DIR` || `~/.config/agent`) writes the table whole; from then the JSON
  is the table and editing `profiles.ts` does nothing until a `/spawn-profiles reset` deletes the
  file. A field the JSON omits falls back to the seed. The file is untrusted: unknown fields and
  bad values are dropped, and a corrupt file is reported and never overwritten.
- `loadOverrides` runs before `registerSpawnTool` because the kind enum is built from the table at
  registration. **A kind created mid-session is not in the schema enum** — adding a kind means the
  JSON plus `/reload`.
- **Resolution is a lookup with a deliberate miss:** `kind` → profile → `default` → parent model.
  An unknown kind is an error naming the configured kinds, never a silent fall-through.
  `model: "inherit"` is explicit. Thinking is clamped to `SPAWN.thinkingCeiling`.
- `validateProfiles` runs on `session_start`: unknown model → warning naming the fallback; no
  description → error (the model cannot pick an undescribed kind).
- **Mode inheritance:** the kind's mode travels as `ZHIPYARD_CHILD_MODE`; `frontliner/state.ts`
  seeds `modeState.pinned` from it at module load — a pre-seeded pin, not a second routing path.
  The child disposes before any `/endpoints` fetch lands, so its price stays an estimate.
- **Roster trap:** `spawn` (and `inqloop`) must be in `ROSTER.keep` or the model never sees them.

## InqLoop (`extensions/inqloop/`)

A tool (`inqloop`), not a command — the model puts the form. Single-select, multiselect, tabs, a
"Type something" row so options never trap. Registered in every mode; outside `tui` it returns a
sentence asking the model to continue in prose. `ui.ts` is the component handed to `ctx.ui.custom()`
(↑↓, Enter, Space, Tab/←→; renders into the resolved width, only the border rules are full-width).
`form.ts` is shape (`normalize`, `summarize`), `config.ts` the tunables.

## Adding things

- **A handler:** new file in `handlers/`, one event family, wire it in `index.ts`, guard mode for
  anything visual.
- **A UI piece:** one file in `ui/`, installed via `layout.ts`, uninstalled in
  `restoreDefaultLayout` (idempotent — `/zeus-view` toggles both ways at runtime).
- **A command:** `pi.registerCommand`. If the *agent* should invoke it, it's a tool — `inqloop` is
  the worked example (`description`, `promptSnippet`, `promptGuidelines`).
- **A tunable:** `config.ts`. Nothing else holds switches.

## Verifying changes

```bash
# types — no tsconfig; check the touched entrypoint
bun x tsc --noEmit --strict --target es2022 --module esnext --moduleResolution bundler \
  --allowImportingTsExtensions --skipLibCheck extensions/zeus/index.ts

# checks — plain assertions, exit non-zero on failure
bun extensions/frontliner/paths.check.ts
bun extensions/spawn/profiles.check.ts
bun extensions/zeus/invariants.check.ts
bun extensions/zeus/checks/childSpend.check.ts
bun extensions/frontliner/judge.check.ts   # hits the classifier over the network; not in the offline set

# smoke: -p (print mode) for billing without a TUI
```

`invariants.check.ts` pins constraints that would otherwise live only in a comment: the frozen
section names, `toolGuidelines` reaching the rules section, signal escalation, and a personality
being unable to claim authority. **When you find a comment that says "must" or "never", that is
where it gets a test** — verify it fails before the fix and passes after.

`judge.check.ts` is the classifier's measurement: 37 labeled commands (deny-first, reversible vs
irreversible, `/tmp` writes labeled irreversible per the predicate's own rule), reporting separation
and the ask-band count, plus an intent-sensitivity probe. The last run: separation 0.95, 0/37 in
the ask band, stable over 3 runs. `git tag` is the one intent-sensitive command (`0.92` benign task
→ `0.57` risky task); everything else ignores `task`. Re-run it before changing `approveAt`,
`strictBelow`, or `Questions.reversible`.

Manual pass after visual edits: `/reload` → `/zeus-view` twice → send one message → `/zeus-session`
(totals match pi's spend) → `Ctrl+T` shows styled reasoning.

## Known gaps

- The classifier's `reversible` against a `task` saying "delete"/"publish" only moves commands
  already near the threshold (`git tag`, `git commit`); `git push` is rejected regardless.
