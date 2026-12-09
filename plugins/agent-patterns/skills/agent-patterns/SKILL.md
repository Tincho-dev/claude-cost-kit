---
name: agent-patterns
description: Choose and design the architecture of an LLM agent or workflow built on the Claude API (single agent, prompt chaining, routing, parallelization, orchestrator-workers, evaluator-optimizer, harness, evals), with model choice per role and cost trade-offs. Use when designing, reviewing or refactoring an agent, a multi-step LLM pipeline, or a multi-agent system, or when an agent costs too much.
---

# Agent patterns

Pick the simplest pattern that does the job. Each step up adds calls, latency, tokens and
failure modes; climb only when the simpler pattern measurably fails.
Based on Anthropic's "Building effective agents" (anthropic.com/engineering/building-effective-agents).

Model roles below use the current lineup: Haiku for cheap classification and checks,
Sonnet as the default worker, Opus for planning, judging and hard reasoning. Confirm
current model IDs and prices with the `claude-api` skill before writing code.

## Decision guide

1. Can one prompt with a few tools do it? -> **Single agent**. Most agents stop here.
2. Are the steps always the same, in the same order? -> **Prompt chaining** (order lives in code).
3. Do inputs fall into distinct classes needing different handling or models? -> **Routing**.
4. Are there independent sub-tasks, or does voting improve accuracy? -> **Parallelization**.
5. Are the sub-tasks unknown until you see the input? -> **Orchestrator-workers**.
6. Is there a clear quality bar a critic can check? -> **Evaluator-optimizer**.
Any agent that touches real systems needs a good **harness**; anything you ship needs **evals**.

## 1. Single agent
One model in a loop: think, call a tool, observe, repeat; stops at a final answer or a step cap.
- Use: few tools, bounded task, steps decided on the fly (support agent, text-to-SQL, research over 2 APIs).
- Avoid: the step order never changes (use chaining); many distinct input types; needs several specialists.
- Model: Sonnet. Add an Opus planning step only when plans stop being obvious.
- Cost: return tool results as `tool_result` blocks, shape the answer with a schema, cap steps.

## 2. Prompt chaining
Fixed pipeline: each call does one job and returns structured output for the next; a cheap
gate between steps stops bad runs early.
- Use: fixed order, clear input/output per step, quality matters more than latency (ETL, reports, compliance checks).
- Avoid: inputs that skip steps; one-call tasks; paths that depend on the input.
- Cost: the order is code, so no tokens are spent re-planning every run.

## 3. Routing
A cheap classifier picks a lane: a specialized prompt or a cheaper model.
- Use: distinct input classes, cost matters on easy inputs (support triage, tiered answers, language detection, moderation).
- Avoid: one path for everything; overlapping classes; one prompt already handles all.
- Model: Haiku routes, Sonnet/Opus lanes. Log the chosen class to tune the split later.

## 4. Parallelization
Independent sub-tasks run at once and a final step merges them, or the same task runs N
times and the answers vote.
- Use: independent parts, latency matters, voting raises accuracy (PR review by aspect, guardrails, fan-out search).
- Avoid: steps depend on each other; shared state; tight token budget (it lowers latency, not cost).
- Cost: cap the fan-out.

## 5. Orchestrator-workers
A planner splits the problem at run time and starts one worker per angle, each in its own
clean context; a synthesizer merges their summaries.
- Use: open-ended research, audits, market or literature reviews, sub-tasks unknown up front.
- Avoid: coding with shared state; tight budgets; a single prompt would do.
- Model: Opus plans and merges, Sonnet (or Haiku) workers.
- Cost: workers return summaries, never raw context. Only the planner and merger see everything.

## 6. Evaluator-optimizer
A generator drafts, an evaluator scores against explicit criteria and lists fixes, repeat
until it passes or hits the round cap.
- Use: clear measurable bar, output improves with critique (code review, translation, tone, data cleanup).
- Avoid: no measurable bar; one pass is good enough; no time budget.
- Model: Sonnet generates, Opus evaluates.
- Cost: always a stop condition and a max number of rounds; score with explicit criteria.

## 7. Harness
Everything around the model: tools, context, permissions, hooks, sandbox.
- Few tools, one job each, error messages that teach the model how to recover.
- Short system prompt / CLAUDE.md; load files on demand; compact or summarize long sessions.
- Hooks: block secrets before a tool runs; format, lint and typecheck after every edit.
- Reads run freely, risky actions ask for permission, everything runs in a sandbox.

## 8. Evals
A small fixed set of real tasks with known answers, run before and after every prompt,
harness or model change. Track success, tokens and turns; keep a change only if the score
goes up; log every run so failures can be replayed. Never trust a single run.
For Claude API work, the `claude-api` skill has `build-eval` and `hillclimb` workflows.

## Review checklist for an existing agent
- Is the pattern the simplest one that works? Could a fixed chain replace a planner?
- Is each role on the cheapest model that holds quality (measured, not assumed)?
- Do workers and tools return summaries instead of raw dumps?
- Are loops bounded (step cap, round cap, budget)?
- Is the prompt prefix stable so prompt caching hits?
- Is there an eval that would catch a regression?
