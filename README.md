# zeus

I run [pi](https://github.com/earendil-works/pi-coding-agent) on OpenRouter — one key, any model, switch whenever I feel like it.
zeus is the skin and brain I built around that: 
a clean screen, cost tracking, zero ceremony.

## What you get

- A layout that stays out of your face: bar on top, costs on the bottom, thinking panel when you ask for it.
- OpenRouter, one key, every model — no five-way subscription graveyard.
- You see exactly what every request cost you. 

Everything is toggleable: `/zeus` switches the whole layout off and hands pi
back its default look.

## Daemons

One extension = one job, named after a Greek figure that has it:

| Daemon  | Job |
|---------|-----|
| **atlas**   | The layout — bars, panels, naming, notices. Computes nothing. |
| **athena**  | The calculator — pricing and every token/cost number. |
| **hestia**  | The keeper — one session record where everything persists. |
| **hephaestus** | The forge — spawns workers on a dedicated tmux bus and drives them. |

## The forge

One pi session dispatches, many pi panes work. Every worker lives on the `zeus`
tmux socket; the dispatcher talks to them over the bus, never by scraping
screens.

The **model** drives the forge with tools — `forge_dispatch`, `forge_wait`,
`forge_intervene`, `forge_kill`. Ask it to "spawn a worker and tell me what it
says" and it does.

The **human** keeps two commands, and one dialog:

| Command | What it does |
|-------|----------------|
| `/halt <agent>` | Kill the worker |
| `/allow <agent> <tool>` | Approve a guarded tool (a blocked worker asks you first) |

When a worker hits a guarded tool, it stops and asks; a dialog pops up in your
TUI — allow it and the worker resumes, refuse it and it continues without that
tool.

## Commands

| Command | What it does |
|-------|----------------|
| `/zeus` | Toggle the zeus layout (off = pi default) |
| `/zeus-rename` | Rename this session from its content |
| `/zeus-session` | Show usage for the last request |
|`ctrl + t`| toggles the thinking panel.|
|`ctrl + f`| toggles the agent roster (Ctrl+E opens the selected agent in a new window).|

## Install

```bash
pi install git:github.com/The-Robin-Hood/zeus
```

That brings the extensions, skills, and themes. Then link your settings:
Working on the code, or letting an agent do it? Everything about the internals
— architecture, contracts, gotchas, how to add a daemon — lives in
[AGENTS.md](AGENTS.md), the guide this repo carries for its own developers.
