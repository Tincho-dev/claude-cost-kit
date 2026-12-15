# claude-cost-kit

See what your Claude Code chats cost, **why** they cost that, and spend less without losing quality.

Existing tools (ccusage and friends) tell you *how much*. This kit also tells you *why* a chat
was expensive (polling loops, huge context, big tool outputs, expired cache, too many calls)
and ships hooks and skills that fix those habits.

It is a Claude Code plugin marketplace with four plugins:

| Plugin | What it gives you |
|---|---|
| `cost-insights` | `cc-cost` CLI + `/cost-report` skill: estimated spend per project and chat from your local transcripts, findings, savings estimates, HTML report. |
| `token-saver` | Hooks that block foreground wait loops and trim huge command output, `/handoff` skill, `lean-context` rules, `scout` subagent (Haiku), optional status line. |
| `autopilot` | Project backlog (SQLite or your own REST API), `/triage` skill and an unattended autopilot that works the queue one item per fresh `claude -p`, with runs, pause and per-turn context usage in a local database. |
| `agent-patterns` | Skill to choose and review LLM agent architectures (single agent, chaining, routing, parallel, orchestrator, evaluator, harness, evals) with model and cost trade-offs. |

## Install

In Claude Code:

```
/plugin marketplace add Tincho-dev/claude-cost-kit
/plugin install cost-insights@claude-cost-kit
/plugin install token-saver@claude-cost-kit
/plugin install agent-patterns@claude-cost-kit
/plugin install autopilot@claude-cost-kit
```

Or from a shell (`--scope user` for every project, `--scope project` for the current repo only):

```
claude plugin marketplace add Tincho-dev/claude-cost-kit
claude plugin install token-saver@claude-cost-kit --scope user
claude plugin install agent-patterns@claude-cost-kit --scope project
```

Requires Node.js 18+. Update later with `/plugin marketplace update claude-cost-kit`.

## cost-insights: what did I spend, and why?

```
/cost-report                 # inside Claude Code
cc-cost --open               # any shell where the plugin is enabled
npx -y github:Tincho-dev/claude-cost-kit --open   # without installing the plugin
```

Options: `--days 30`, `--project <text>`, `--top 15`, `session <id-prefix>`, `--json <file>`,
`--dir <config dir>` (repeatable), `--prices <file>`.

It reads every `~/.claude*` folder (handy with several accounts, e.g. `.claude` and
`.claude-personal`) plus `CLAUDE_CONFIG_DIR`. Everything stays on your machine: the HTML
report is written to `~/.cc-cost/report.html`, nothing is uploaded.

**Costs are estimates at API list prices.** On Pro, Max or Team seats your bill is different;
use the numbers to compare projects and chats. Override prices with
`--prices prices.json` (`{"opus-5-5": [4, 20, 0.2]}` = input, output, cache read in $/MTok).

### Findings

| Finding | Signal in the transcript | Fix |
|---|---|---|
| Polling loops | Calls that only woke up after `sleep` / `until` / `Start-Sleep` loops | Run jobs with `run_in_background`, use Monitor. token-saver blocks long sleeps. |
| Large context | Calls re-reading more than 150k tokens | One chat per task, `/handoff` then `/clear`. |
| Large tool outputs | Tool results over 20 KB, priced by how many later calls re-read them | Filter output, read by line range, `scout` subagent. token-saver trims huge output. |
| Expired cache | Full cache rewrite after a pause over 5 minutes | Reply in one go, or hand off before a break. |
| Many calls per message | More than 20 model calls per message | Full task up front, delegate exploration, lower effort. |
| Repeated compactions | 2+ compactions in one chat | Split tasks across chats. |
| Opus-heavy | Over 90% of spend on Opus | Sonnet for routine work, Opus for planning and hard bugs. |

Savings are rough and overlap between rules.

## token-saver

- **guard-wait hook** (PreToolUse, Bash/PowerShell): denies foreground waits (`sleep` ≥ 30 s or a
  polling loop) and tells Claude to run the command in the background instead. Add
  `# allow-wait` to a command to let it through. `TOKEN_SAVER_MAX_SLEEP` changes the limit.
- **trim-output hook** (PostToolUse, Bash/PowerShell): output over 30,000 characters keeps its
  head and tail; the full text is saved to a temp file Claude can grep.
  `TOKEN_SAVER_MAX_OUTPUT` changes the limit.
- **ctx-watch hook** (PostToolUse, all tools): when the context passes 150k tokens, tells the *model*
  (the status line only tells you) to finish the step, commit and propose `/handoff` + a fresh chat;
  once more every 50k. Reads only the transcript tail (~1 ms). `TOKEN_SAVER_CTX_WARN`, `TOKEN_SAVER_CTX_STEP`.
- **chunk-read hook** (PostToolUse, Bash/PowerShell/Read): on the 2nd and 5th piece of the same file read
  by line ranges (`sed -n A,Bp`, Read with offset/limit), suggests reading it whole once instead.
- **explore-watch hook** (PostToolUse, all tools): when the context grew `TOKEN_SAVER_EXPLORE` tokens (default 40000)
  since the chat started and no file was changed (Edit/Write or a write/commit by shell), tells the model to write with
  what it knows, batch the remaining reads or hand them to a subagent; research-only chats ignore it.
- **end-handoff hook** (Stop): over 150k, a reply that ends asking "continue with X?" is sent back once to
  write the handoff and end with "close this chat" + one prompt to paste in a fresh chat. `TOKEN_SAVER_HANDOFF_AT`.
- **`/handoff`**: writes a 60-line state file so you can `/clear` and continue in a small context. Next steps are
  ready to execute (file, line or function and the change, plus what was already searched) and the prompt for the
  fresh chat carries them, so it writes from its first calls instead of searching again.
- **`lean-context` skill**: working rules for long tasks (background jobs, read by range, filter output, delegate).
- **`scout` subagent**: read-only explorer on Haiku at low effort; returns `path:line` summaries.
- `TOKEN_SAVER_OFF=1` disables all the hooks.

Optional status line (model · context · session cost, with a hint to hand off when context is
large). Add to `~/.claude/settings.json`, pointing at your clone or the plugin cache:

```json
{ "statusLine": { "type": "command", "command": "node /path/to/claude-cost-kit/plugins/token-saver/scripts/statusline.mjs" } }
```

### Context window tips

- On 1M-context models Claude Code auto-compacts around 400k by default. Keep that; avoid
  `/autocompact 1M` unless a task truly needs it. Try `/autocompact 250k` for a week and compare
  with `cc-cost --days 7` if your chats are long.
- The biggest lever is not the window size but how many calls carry a large context:
  one chat per task beats a bigger or smaller window.

## autopilot: a backlog that works itself

Big tasks get expensive when one chat carries them: every call re-reads a context that only grows. The autopilot splits the work
into backlog items and gives **each turn a fresh `claude -p`** with a clean context; the item text and the turn's final line are
the handoff. Needs Node 22.5+ (built-in SQLite) and git.

```
backlog add "Slice 1: ..." --text "what, where, how to verify" --queue   # or /autopilot plan <big task>
/triage [scope]                     # close done, drop stale, merge duplicates, propose the queue; applies with your OK
autopilot dry                       # queue, exact command, clean tree?
autopilot smoke                     # launch test with haiku (~US$0.001)
autopilot start --turns 12          # detached (--effort e: default for items without one); `autopilot run` for a terminal or a supervisor
autopilot status | pause | stop     # pause ends after the current turn, stop kills it
autopilot report                    # per turn: line, minutes, tool turns, cost, model calls, peak context
```

- **Backlog**: its own SQLite in `.claude/autopilot/autopilot.db` (the folder ignores itself in git; `AUTOPILOT_HOME` moves it
  anywhere), apart from your app's database, or an existing REST backlog
  (`"backlog": {"type": "http", "url", "tokenFile", "statusMap", "items", "queueOrder"}` in `.claude/autopilot.json`).
  Statuses: `idea queue doing review decide done dropped`.
- **Each turn** marks its item `doing`, does one verified slice, commits only its own paths (never push, stash, reset), and leaves
  the item in `review` (done), `queue` (more slices; the next turn continues it right away) or `decide` (needs you), ending with
  `DONE|NEXT|BLOCKED|WAIT #id ...`. Deny list in `plugins/autopilot/permissions.json`; project rules (tests, forbidden areas) in
  `.claude/autopilot-rules.md`, appended to every prompt.
- **Runs in the database**: each run and turn is a row (pid, heartbeat, desired vs real state, item, cost, session id, model calls,
  peak context). Pause is a desired state the runner reads at safe points, so `status` shows whether it was taken; a run whose
  process died is marked `dead`.
- **Safe beside you**: a dirty tree is cleaned by a cleanup turn when no other Claude session is active (read from the
  transcripts, excluding the autopilot's own); with an active session it waits, then works beside it without touching its files.
- **Effort per item**: each turn runs `claude -p --effort <level>`: the item's own (`backlog set <id> --effort medium`,
  `backlog add ... --effort medium`, or `effort` in a triage plan) or the default `effort` of `.claude/autopilot.json` (`low`).
  A turn that does not finish is retried right away one level up, up to `effortMax` (`medium`); one that ends `BLOCKED` goes
  up a level for when you requeue it. Efforts live in the autopilot's own database, also with an http backlog, so the app's
  database is never touched; `autopilot report` shows the effort of each turn.
- **Usage limits**: waits for the reset time in the limit message, switching to the next launcher in `accounts` first; a turn cut
  with uncommitted work is continued by a fresh session instead of being dropped.

## agent-patterns

A skill Claude loads when you design or review an agent or multi-step LLM pipeline: a decision
guide from the simplest pattern up, when to use or avoid each, model per role, and cost notes.
Install it per project (`--scope project`) where you build agents. Based on Anthropic's
[Building effective agents](https://www.anthropic.com/engineering/building-effective-agents).

## Development

```
npm test                         # node --test, no dependencies
node plugins/cost-insights/bin/cc-cost.mjs --help
claude plugin validate .
```

MIT license.
