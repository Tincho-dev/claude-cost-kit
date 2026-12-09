---
name: lean-context
description: Working rules that keep the context small without losing quality. Use for long or multi-step coding tasks, when running builds, tests, servers, scrapers or any long job, when reading large files or logs, and when the context is already large (over ~150k tokens).
---

# Lean context

Every model call re-reads the whole conversation. What makes a chat expensive is not one
big answer: it is hundreds of calls each carrying everything read so far. Keep the
context small and the number of calls low, and quality stays the same or improves.

## Waiting for things

- Never poll in the foreground (`sleep`, `until ...; do sleep`, `Start-Sleep` loops).
  Start long jobs with `run_in_background: true` and keep working, or stop and wait for the
  completion notice. Use Monitor to watch a log for a specific line.
- One check after the job ends beats ten checks while it runs.

## Reading

- Locate before reading: `grep -n` / Grep / Glob first, then read only the line range you need.
- Do not `cat` whole files or Read files over ~400 lines without `offset`/`limit`.
- Do not re-read a file you already have in context unless it changed.

## Command output

- Filter at the source: `| tail -n 40`, `| grep -E "error|fail"`, `--quiet`, `-q`, `--silent`,
  `--reporter=dot`, `git --no-pager log --oneline -20`.
- Send big output to a file and grep it: `cmd > out.log 2>&1; grep -n "ERROR" out.log | head`.
- Tests: run the single failing test, not the whole suite, while iterating.

## Delegating

- Wide searches ("where is X used", "how does module Y work", "find all callers") go to the
  `scout` subagent (or Explore). Only its summary enters this context.
- Ask subagents for conclusions with `path:line`, not file contents.

## Scope

- One chat per task. When a task ends, suggest `/handoff` and a fresh chat.
- Get the whole task up front; batch questions to the user into one message.
- Prefer one larger, well-planned edit over many tiny edit-check cycles.
