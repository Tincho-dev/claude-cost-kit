---
name: triage
description: Triage the project backlog (all of it, an area, or a topic in plain words) - close what is done, drop what is stale, merge duplicates keeping the newest, show the plan for the user's OK, apply it in one command and propose the autopilot queue. Use when the user says /triage [scope], "clean up the backlog", "close stale items", "what is left of X", "limpiá los pendientes de X".
argument-hint: "[scope: areas or a topic] [note]"
---

# /triage [scope] [note]

Goal: close everything that can be closed, merge what repeats, keep the newest, and leave the user only what is current and short.
Backlog CLI: `backlog` (on PATH when the plugin is enabled; otherwise `node "${CLAUDE_PLUGIN_ROOT}/bin/backlog.mjs"`).

- **Scope**: empty = every open item; otherwise area keys (`backlog areas` lists them) or plain words translated to areas. A topic
  that crosses areas: `backlog search <words>`.
- **Note**: new context for this run only (an umbrella closed, a change of direction). If it should hold always, it goes in the
  project's triage context file.

## Context that rules (an item that contradicts it is stale)

- Read `.claude/triage-context.md` if the project has one (config key `triageContext` in `.claude/autopilot.json`): project facts
  such as "X replaced Y on <date>", current umbrellas, the roadmap order. Read `CLAUDE.md` for the rules.
- **The newest decision wins**: between answered decisions, specs and items that contradict each other, the most recent holds;
  the old one is dropped ("replaced by #N") or rewritten to follow the new one.
- **One item per thing**: two items about the same thing = one; two pieces of code doing the same thing = the item is to unify them.

## Steps (4 calls for one area; ~10 for the whole backlog, in a fresh chat)

1. **Read**: `backlog areas` + `backlog dump [--area a,b] --short 300 --out .claude/autopilot/dump.txt` and read it whole (by
   parts with Read only if it is huge). In the same command, open slices of specs if the project keeps them
   (e.g. `grep -n -E '^\*\*Status|\[( |~)\]' specs/*/spec.md`); with a scope, only those on the topic.
2. **Verify** against the code and data in batches: one Bash with every `git grep`, one script with the read-only queries. Classify:
   - **done**: already in the code or data, verified by grep or query (say how);
   - **drop**: stale (changed direction, mechanism gone, nobody will do it), reason in one line;
   - **merge**: keep the newest or the umbrella; the source is dropped and its summary added to the target;
   - **current**: if the text is outdated (numbers, paths), **rewrite** it short with today's facts;
   - **new**: only if missing and `backlog search` finds nothing that covers it;
   - **decide**: needs the user; the questions go in the item (`decide`), not in the chat;
   - **cross with specs**: an item that repeats an open slice is dropped ("followed by spec X slice Y").
3. **Plan for the OK**: one Bash that writes `.claude/autopilot/plans/triage-<yyyy-mm-dd>-<scope>.json` with a heredoc (format at the
   top of `lib/plan.mjs`: `date, new, drop, done, merge, append, rewrite, decide, queue, effort`) and runs `backlog apply <plan> --dry`: it
   validates (missing or closed ids stop it) and prints one line per item. The plan also proposes the autopilot `queue`: current
   items that can be solved without a decision or anything outside the repo, in roadmap order, and an `effort` per queued item:
   `low` for small, mechanical ones (one file, a clear change), `medium` for big ones (several files, a design choice, a hard bug)
   or ones that already failed a turn (`backlog show <id>`: an `[autopilot ...] did not finish` note). Reply with a summary (how many
   done / drop / merge / rewrite / decide, the queue, the 5-10 most debatable) and **wait for the OK**.
4. **With the OK**: `backlog apply <plan>` and `backlog areas` as a recount, in one command. Reply with the current items left, one
   line each. Offer what takes under an hour without a decision as separate follow-up work.

## Do not

Apply without the OK, reopen dropped items, create "review later" items, leave something stale open to avoid deciding, or leave
the plan in a temp folder. In doubt between current and stale, drop it with the reason: if it is needed again it comes back, short
and current.
