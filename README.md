# zeus

A software factory built on [pi](https://github.com/earendil-works/pi-coding-agent).
Not a config dump and not just a package: zeus is the controller, and every
extension under it owns a dedicated piece of the factory. Extensions are named
after Greek figures each daemon has one job and may grow independently.

```
zeus/                      the factory
  extensions/hestia/       keeper of state — the single owner of session persistence
  extensions/athena/       the calculator — all pricing and cost/token math
  extensions/atlas/        the layout constructor — screen layout for the pi TUI
  skills/                  personal skills
  themes/                  JSON themes
  AGENTS.md  settings.json  models.json    → symlinked into ~/.pi/agent/
```

## Daemons

| Daemon | Job | Status |
|-----|-----|--------|
| **atlas** | Layout constructor: bar, widgets, session naming. Computes nothing — asks athena to bill, reads the result from hestia. Commands keep their historical names: `/zeus`, `/zeus-rename`, `/zeus-session`, `/zeus-notify`. | active |
| **athena** | The calculator: knows provider pricing (fetches OpenRouter endpoint rates once per model per session, else uses catalog rates), does all cost/token math, persists via hestia. Also captures the routed upstream from OpenRouter stream events herself. | active |

| **hestia** | Keeper of state: the single owner of session persistence. Owns the `zeus-data` session record; daemons write records through her and read via her events. | active |

<!-- Upcoming daemons (not yet implemented): -->
<!-- | **operators** ("the labours") | Sub-agent roster — each operator is one dedicated worker. Will be handled its own way later. | deferred | -->

## Contracts

- **`zeus-data`** — the one merged session-file record holding every daemon's
  durable state, sections keyed by daemon name, owned and persisted by hestia.
  A daemon's section shape is its own contract with its readers; changing it
  needs care. Last line on the branch wins; everything is appends, nothing is
  cached across reloads or resumes.
- **`athena:bill`** — atlas sees usage → emits `athena:bill { usage?, model }`
  → athena prices it (cached upstream rates or catalog fallback, refined by one
  endpoint fetch per model per session), computes totals, writes via
  `hestia:write { daemon: "athena" }` → atlas mirrors the record into the bar on
  `hestia:changed`. Atlas holds no math; athena holds no rendering. Billed
  assistant messages only — `session_compact` bills with `usage` undefined so
  the totals absorb the compaction call. In print mode (`-p`) the async rate
  refine may not land before pi exits; the catalog-rate record stands.
- **hestia's event API** — the bus is synchronous, so these events are calls:
  `hestia:read { daemon, cb }`, `hestia:write { daemon, data }` (persists as a
  custom entry, broadcasts `hestia:changed`), `hestia:restored { daemons }`
  after rebuild. Daemons seed on `hestia:restored`, never in `session_start` —
  the restore emit happens inside hestia's rebuild, so ordering is guaranteed
  regardless of extension load order. Daemons own record shapes; hestia stores
  them opaquely.
- Widget/status keys (`atlas:*` in `config.ts`) are namespaced per daemon and must
  never collide.

## Adding a daemon

One extension = one dedicated concern, in `extensions/<daemon>/`. Keep module
boundaries inside it (one file per concern), name its widget keys
`<daemon>:*`, and if it touches session persistence, extend `zeus-data` — don't
invent a parallel record type.

## Setup on a new machine

```bash
pi install git:github.com/The-Robin-Hood/zeus   # extensions/skills/themes + npm deps
ln -s <repo>/settings.json <repo>/models.json <repo>/AGENTS.md ~/.pi/agent/   # per file
```

`auth.json` holds API keys — paste it manually into `~/.pi/agent/`.
**Never commit it.**
