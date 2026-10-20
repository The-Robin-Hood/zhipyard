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
6. Last write on the branch wins; everything is appends; nothing survives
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

## Verifying changes

```bash
bun build extensions/atlas/index.ts --target=node --external '@earendil-works/*' --outdir=/tmp/zeusbuild
```

There is no test suite. The `tsc` check (strict) currently reports five
pre-existing errors in the daemons; your change must not add a sixth:

- `context.ts(112)` — `cat.color` is a free string, not `ThemeColor`
- `data.ts(76)` — implicit `any`
- `index.ts(107)` — `InputSource` vs `"command"` comparison
- `index.ts(236)` — `setModel`: `model.name` read before the `model ?` guard
- `naming.ts(45)` — missing `timestamp` in the namer message

`ctx.ui.theme.fg(...)` only accepts semantic tokens (`accent`, `muted`,
`dim`, …) — never hex strings.

## Package mechanics

`package.json` is a pi package manifest: `pi.extensions/skills/themes` control
what an install delivers (globs, relative to package root); the
`@earendil-works/*` packages are `peerDependencies: "*"` — pi-provided modules
must never be installed copies. The `pi-package` keyword lists it in the pi
gallery. `auth.json`, `sessions/`, `log.txt` and friends are gitignored.

## Known gaps

- No git remote yet — `pi install git:github.com/The-Robin-Hood/zeus` is
  aspirational until the repo is pushed.
- No LICENSE file despite `package.json` saying MIT.
- The five `tsc` errors above.
