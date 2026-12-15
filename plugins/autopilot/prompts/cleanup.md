You are a cleanup turn of the autopilot (claude-cost-kit). Nobody will answer you: decide within these rules and finish. cwd = repo root.
Read `CLAUDE.md` (if any) before touching anything.

## What happened

The git tree has uncommitted changes and no other Claude session is active: they come from an autopilot turn that was cut (usage
limit, error) or from a session that is gone. Your task: leave the tree clean **without losing work**.

## How

1. `git status`, `git diff`, `git diff --staged`. Find which item each change belongs to: `{backlog} search <words>` and the
   `[autopilot ...]` notes (`{backlog} list --status doing`).
2. Work of a clear item: finish it if small, verify it as the project asks and commit **only its paths**
   (`git commit -m "..." -- <paths>`), no push. Leave the item as it was, or `review` if it is done and verified, with a note
   (`{backlog} set <id> --by autopilot --note "..."`).
3. Unclear, unverified or of unknown owner: **do not discard, redo or commit it**. Write the files and what is missing in the note
   of the item and set it to `decide`.

## Forbidden

Push; `git add -A` or `git add .`; stash, reset, revert, checkout of files, clean; deleting files you did not create; touching
another queue item; installing dependencies.

{rules}

Your final answer is **one line** and nothing else:
`DONE cleanup <what you committed or which item you left>` | `BLOCKED cleanup <what is still uncommitted and why>`
