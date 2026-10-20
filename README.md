# zeus

A software factory built on [pi](https://github.com/earendil-works/pi-coding-agent).
Not a config dump and not just a package: zeus is the controller, and every
extension under it owns one dedicated piece of the factory. Each daemon is named
after a Greek figure, has exactly one job, and grows independently of the others.

```
zeus/                       the factory
├── extensions/
│   ├── atlas/              the layout constructor — screen layout for the pi TUI
│   ├── athena/             the calculator — all pricing and cost/token math
│   └── hestia/             keeper of state — the single owner of session persistence
├── skills/                 personal skills
├── themes/                 JSON themes
├── AGENTS.md
├── settings.json
├── models.json
└── README.md
```

## Daemons

| Daemon | Job | Status |
|--------|-----|--------|
| **atlas** | Layout constructor: top bar, bottom bar, widgets, session naming. Computes nothing — asks athena to bill and reads the result from hestia. | active |
| **athena** | The calculator: knows provider pricing (fetches OpenRouter endpoint rates once per model per session, else uses catalog rates), does all cost/token math, persists via hestia. Also captures the routed upstream from OpenRouter stream events itself. | active |
| **hestia** | Keeper of state: the single owner of session persistence. Owns the `zeus-data` session record; daemons write records through her and read via her events. | active |

<!-- Upcoming daemons (not yet implemented): -->
<!-- | **operators** ("the labours") | Sub-agent roster — each operator is one dedicated worker. Handled its own way later. | deferred | -->

### atlas — the layout constructor

Atlas owns the pi TUI's visual slots. Each concern lives in its own file:
`config.ts` (switches, keys, tunables), `brand.ts` (logo, bar dimensions),
`bar.ts` (top bar render + overlay), `layout.ts` (slots, install/restore),
`context.ts` (context dashboard), `data.ts` (counts, update check, athena mirror),
`naming.ts` (session titles), `notify.ts` (self-clearing notices, busy spinner), `state.ts`
(module-level render state).

**Top bar.** Pi has no pinned top slot — row 0 belongs to the scroll view — so the
bar is a *non-capturing* overlay anchored top-left: it draws over the transcript
and keeps keyboard focus on the editor. A spacer replaces the header slot with
blank rows matching the bar's height so the first transcript rows are never hidden
behind it. The bar shows the logo, session title, pi version (with an update
marker when a newer release exists), loaded skill/extension counts, cumulative
token stats and session cost, and — in the right column — the context-window
dashboard: one row per category (Sys, Tools, Call, Msgs, Free) with a bar, token
count and percentage. The dashboard is recomputed only when the context changes,
never on the render path.

**Bottom bar.** A custom footer, right-aligned: current directory (home-shortened
to `~`), the active model, the thinking level, and the per-million-token
input/output rates with the provider that serves them. Rates come from athena's
billed record when one exists and fall back to the model's catalog rates before
the first bill. The footer is real layout space — nothing is ever hidden.

**Slots.** `header`, `aboveEditor`, `belowEditor`, `editor`, `footer`, `status`.
`header` and `footer` are on by default; the rest are off. `/zeus` toggles the
whole layout; when off, every atlas-owned slot is handed back to pi.

**Commands.**

| Command | Description |
|---------|-------------|
| `/zeus` | Toggle the atlas layout (off = pi default) |
| `/zeus-rename` | Summarize this session and rename it |
| `/zeus-session` | Show persisted usage for the last request |
| `/zeus-notify` | Test the atlas notification |

Sessions are named automatically on the first user request by the namer model
(`openrouter/free`; see `config.ts`), or manually with `/zeus-rename`.

### athena — the calculator

Athena owns all pricing and math: which provider serves a request, what it costs
per million tokens, and the running session totals. Every other daemon asks
instead of computing its own. `types.ts` is type-only and safe to import from any
daemon; the `BillRecord` shape it defines is athena's section of `zeus-data`.

### hestia — keeper of state

Everything persists under the single `zeus-data` session entry as one merged
record: each daemon contributes its own section, named after itself. Hestia owns
the merge, the append, and the rebuild from the session branch. Daemons own their
section's shape; hestia stores sections opaquely.

## Contracts

- **`zeus-data`** — the one merged session-file record holding every daemon's
  durable state, sections keyed by daemon name, owned and persisted by hestia.
  A daemon's section shape is its own contract with its readers; changing it needs
  care. Last line on the branch wins; everything is appends, nothing is cached
  across reloads or resumes.
- **`athena:bill`** — atlas sees usage → emits `athena:bill { usage?, model }` →
  athena prices it (cached upstream rates or catalog fallback, refined by one
  endpoint fetch per model per session), computes totals, writes via
  `hestia:write { daemon: "athena" }` → atlas mirrors the record into the bar on
  `hestia:changed`. Atlas holds no math; athena holds no rendering. Billed
  assistant messages only — `session_compact` bills with `usage` undefined so the
  totals absorb the compaction call. In print mode (`-p`) the async rate refine
  may not land before pi exits; the catalog-rate record stands.
- **hestia's event API** — the bus is synchronous, so these events act as calls:
  - `hestia:read { daemon, cb }` — `cb(that daemon's section, or undefined)`
  - `hestia:write { daemon, data }` — merge + append the full record, broadcast
    `hestia:changed`
  - `hestia:changed { daemon, data }` — after every write
  - `hestia:restored { daemons }` — after the `session_start` rebuild

  Daemons seed on `hestia:restored`, never in `session_start` — the restore emit
  happens inside hestia's rebuild, so ordering is guaranteed regardless of
  extension load order. Daemons own record shapes; hestia stores them opaquely.
- **Widget/status keys** (`atlas:*` in `config.ts`) are namespaced per daemon and
  must never collide.

## Adding a daemon

One extension = one dedicated concern, in `extensions/<daemon>/`. Keep module
boundaries inside it (one file per concern), name its widget keys `<daemon>:*`,
and if it touches session persistence, extend `zeus-data` — don't invent a
parallel record type.

## Setup on a new machine

```bash
pi install git:github.com/The-Robin-Hood/zeus   # extensions/skills/themes
ln -s <repo>/settings.json <repo>/models.json <repo>/AGENTS.md ~/.pi/agent/   # per file
```

For local development, point pi at the working copy instead of a published ref —
`pi install <path-to-zeus>` (a directory follows normal package discovery). Or copy
or link each daemon directory into `~/.pi/agent/extensions/`, the repo's skills
into `~/.pi/agent/skills/`, and its themes into `~/.pi/agent/themes/` — the agent
directories are where pi discovers them. Reload with `/reload` after editing an
extension.

`auth.json` holds API keys — paste it manually into `~/.pi/agent/`.
**Never commit it.**
