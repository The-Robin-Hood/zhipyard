# zhipyard

A tiny software factory for [pi](https://github.com/earendil-works/pi-coding-agent): the `zeus`
extension draws a clean screen that shows what the model is thinking and what it costs you.

Made for [OpenRouter](https://openrouter.ai) — one key, every model, switch whenever you like.
zeus meters whatever you run, request by request.

## What you get

- A quiet layout: session, model and a context-window breakdown up top; rates at the bottom. Nothing floats over your text unless you ask.
- Live costs — what each request cost and what the session adds up to. Close a session, reopen it later, the numbers are still there.
- A thinking panel (`Ctrl+T`) that shows the model's reasoning as styled markdown, scrollable while it streams.
- Sessions named for you, from their content.
- A model that asks instead of guessing: the `inqloop` tool puts a real form to you — one question or several as tabs, single pick or multiselect, and a "Type something" row so a short option list is never a dead end.
- Delegation you configure once: the `spawn` tool runs one scoped task in a child agent with the model, thinking level and mode its profile names — no model picking at run time.
- One switch to get pi's default look back: `/zeus-view`.

## Commands

| | |
|---|---|
| `/zeus-view` | Toggle the zeus layout (off = pi default) |
| `/zeus-rename` | Rename this session from its content |
| `/zeus-session` | Show usage for the last request |
| `/spawn-profiles` | Show the spawn profiles and whether their models resolve |
| `Ctrl+T` | Toggle the thinking panel |
| `/handoff` | Compact this conversation for the next agent |

Start `pi --minimal-zeus` to skip the header and footer, or flip the switches in `extensions/zeus/config.ts`.

## What's in the box

```
extensions/zeus/       the skin and the metering
extensions/frontliner/ the run posture: tool roster, routed prompt, call gates
extensions/inqloop/    the ask tool: forms the model puts to you mid-run
extensions/spawn/      the spawn tool: one child agent, model + thinking + mode from a profile
skills/handoff/        /handoff for passing work to a fresh agent
themes/                catppuccin-mocha
```

Costs are persisted inside pi's own session file — no sidecar database, nothing extra to back up.

## Install

```bash
pi install git:github.com/The-Robin-Hood/zhipyard
```

Pi picks up the extension, the skill and the theme. Pick a model with `/model`; zeus prices whatever
you run.

Building on the code, or letting an agent do it? [AGENTS.md](AGENTS.md) is the map to the internals —
the event flow, the record contract, and the gotchas.
