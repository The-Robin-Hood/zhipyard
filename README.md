# zeus

A software factory built on [pi](https://github.com/earendil-works/pi-coding-agent).
Not a config dump and not just a package: zeus is the controller, and every
extension under it owns a dedicated piece of the factory. Extensions are named
after Greek figures each daemon has one job and may grow independently.

```
zeus/                      the factory
  extensions/atlas/        the layout constructor — screen layout for the pi TUI
  skills/                  personal skills
  themes/                  JSON themes
  AGENTS.md  settings.json  models.json    → symlinked into ~/.pi/agent/
```

## Daemons

| Daemon | Job | Status |
|-----|-----|--------|
| **atlas** | Layout constructor: bar, widgets, session naming, usage stats. Commands keep their historical names: `/zeus`, `/zeus-rename`, `/zeus-session`, `/zeus-notify`. | active |

<!-- Upcoming daemons (not yet implemented): -->
<!-- | **operators** ("the labours") | Sub-agent roster — each operator is one dedicated worker. Will be handled its own way later. | deferred | -->
<!-- | **hestia** | Keeper of state: manages persisted session records; other extensions read from it. | planned | -->

## Contracts

- **`zeus-data`** — the shared session-file record (usage per request). Written
  by atlas today, intended to be read/written by Hestia and others. Its shape
  is a cross-extension contract, not private state. Changing it needs care.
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
