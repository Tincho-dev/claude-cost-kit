---
name: cost-report
description: Estimate what Claude Code chats and projects cost and explain why, from the local transcripts in ~/.claude*. Use when the user asks how much they spent, which project or chat cost the most, why a chat was expensive, or how to spend less ("cuánto gasté", "qué chat gastó más", "costos").
argument-hint: "[--days N] [--project text] [session <id>]"
allowed-tools: Bash(cc-cost:*), Bash(cc-cost.cmd:*), Bash(node:*), Bash(npx:*)
---

# Cost report

Run the analyzer. The plugin puts `cc-cost` on the PATH of the Bash tool:

```bash
cc-cost $ARGUMENTS --open
```

If `cc-cost` is not found, run `npx -y github:Tincho-dev/claude-cost-kit $ARGUMENTS --open`.
Useful flags: `--days 30`, `--project <text>`, `--top 15`, `session <id-prefix>` for one chat,
`--json <file>` for raw metrics. It reads every `~/.claude*` folder (several accounts are fine).

Then answer in the user's language, short:

1. Total estimated spend and the top 3 projects. Say once that these are API list-price
   estimates; on Pro/Max/Team seats the bill is different, so use them to compare.
2. The 3-5 most expensive chats, each with the main reason (its findings).
3. The 3 changes with the biggest impact for this user, concrete to their data
   (e.g. "56 chats woke up from sleep loops: run jobs in background").
   Mention the `token-saver` plugin hooks/skills when they address a finding.
4. The HTML report path.

Do not paste the whole terminal output back. Do not read the transcripts yourself: the
analyzer already did, and reading them would fill this context.
