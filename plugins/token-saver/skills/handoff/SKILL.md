---
name: handoff
description: Write a short handoff file with the state of the current task so the user can /clear and continue in a fresh, small context. Use when a task or spec item is finished, before starting an unrelated task, when the context is above ~150k tokens, or when the user says handoff, "pasame el estado", "seguimos en otro chat".
argument-hint: "[optional file path or topic]"
---

# Handoff

A fresh chat that starts from a 60-line summary is much cheaper than a chat that keeps
re-reading 300k tokens of history on every call, and it usually performs better too.

## Steps

1. Pick the file:
   - If the user gave a path in `$ARGUMENTS`, use it.
   - If the project keeps specs or a backlog (`specs/`, `PENDIENTES`, `TODO.md`, `docs/`), append a
     "Handoff" section to the spec/item being worked on.
   - Otherwise write `.claude/handoff/<YYYY-MM-DD>-<short-topic>.md` in the project root.
2. Write it with these sections, **60 lines max**, facts only, no narration:
   - **Goal**: one or two lines.
   - **Done**: what changed, with `path:line` references. No code dumps.
   - **State**: what works, what is half-done, what is broken right now.
   - **Decisions**: choices made and why (one line each), including rejected options.
   - **Next steps**: numbered, concrete, the first one doable immediately.
   - **Verify**: the exact commands to check the work (tests, build, a URL).
   - **Gotchas**: environment quirks, credentials location (never the secret itself), slow commands.
3. Do not include secrets, tokens, or long logs. Point to files instead.
4. Reply with only (in the user's language):
   - "Close this chat" (es: "Cerrá esta sesión") and why in one line (context size, plan ready),
   - the file path, and
   - ONE fenced prompt to paste in a fresh chat: `Continuamos desde @<path>. Leelo y seguí con los pasos 1..N`,
     plus the next steps in one line each. A step that needs the user's approval (outward action, a decision)
     goes in as an explicit line they keep or delete before pasting, never as a closing question.
   Never end a large chat with "want me to continue with X?": that keeps the work in the big context.

## When to suggest it on your own

- A task or spec item just finished and the user moves to another one.
- The conversation has been compacted before, or context is clearly large.
- You are about to start a long wait (build, deploy, test suite) on a large context.
