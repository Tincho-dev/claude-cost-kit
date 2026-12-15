---
name: autopilot
description: Run the backlog unattended - one fresh `claude -p` per queued item, one verified slice per turn, with runs, pause and per-turn context usage in a local database. Also splits a big task into queued slices. Use when the user says /autopilot, "work the queue overnight", "launch the autopilot", "pause the autopilot", "how did the run go", "split this big task for the autopilot", "autopiloto".
argument-hint: "[setup | plan <big task> | launch | status | pause | report]"
---

# /autopilot

CLIs on PATH when the plugin is enabled (otherwise `node "${CLAUDE_PLUGIN_ROOT}/bin/<name>.mjs"`): `backlog` and `autopilot`.
Each turn is a fresh session with a clean context; the item text and the `NEXT` line are the handoff between turns, so a big task
never grows one huge context. Needs Node 22.5+ (built-in SQLite) and git.

## setup (once per repo)

1. Optional `.claude/autopilot.json` (versioned): `accounts` (launchers in priority order, e.g. `["claude-work", "claude"]`),
   `model`, `effort` (default `low`) and `effortMax` (default `medium`), `turns`, `minutes`, `afterRun` (a measurement to run at the end), `backlog` (default SQLite in
   `.claude/autopilot/autopilot.db`; or `{"type": "http", "url", "tokenFile", "statusMap", "items", "queueOrder"}` for an existing
   REST backlog). Defaults in `lib/config.mjs`.
2. `.claude/autopilot-rules.md`: what this project forbids and how to verify (test and build commands, areas the autopilot must not
   touch, e.g. production data or devices). It is appended to every turn's prompt.
3. `.claude/triage-context.md` for `/triage` (facts that make items stale).
4. `autopilot smoke` (haiku, ~US$0.001) proves the launcher, permissions and final-line parsing.

## plan <big task>

Split it into vertical slices, each usable and verifiable alone, in order. One `backlog add "<slice title>" --text "<what, where,
how to verify>" --area <area> [--effort medium] --queue` per slice (or a plan with `new` + `queue` and `backlog apply`). Name files and functions you
already found so the turn starts writing instead of searching. Effort: leave the default (`low`) for small, mechanical slices
(one file, a clear change); `--effort medium` for big ones (several files, a design choice, a hard bug). Show the queue (`backlog queue`) and stop: the user launches it.

## launch

1. `autopilot dry`: queue, the exact command of the first turn, clean tree. A dirty tree is either cleaned by a cleanup turn (no
   other session active) or left alone while the autopilot works beside it (another session active).
2. `autopilot start [--turns 12]` (detached) or `autopilot run` inside a process supervisor. Never wait on it from a chat: the
   chat would re-read its whole context on every check.

## status | pause | report

- `autopilot status`: desired vs real state and heartbeat; says whether a pause was taken.
- `autopilot pause` ends after the current turn; `autopilot stop` also kills the current turn. Starting again resumes the queue.
- `autopilot report [run]`: per turn the final line, item status, minutes, tool turns, cost, model calls and peak context
  (from the turn's transcript); `cc-cost session <id>` for the per-call detail. Then review the items in `review`
  (`backlog list --status review`) and approve (`done`) or send back with feedback (`queue` + a note).

Turn results: `review` done and verified; `queue` one slice done, more left (the next turn continues it right away, up to
`sameItemMax`); `decide` needs the user. A turn that does not finish is retried at once one effort level up (up to `effortMax`);
a `BLOCKED` item goes up a level for its next try. Two failed turns in a row stop the run; a usage limit waits for the reset time in the
message, switching to the next account first.
