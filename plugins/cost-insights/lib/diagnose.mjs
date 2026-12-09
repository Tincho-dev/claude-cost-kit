// Turns session metrics into findings: what made a chat expensive and what to change.
// Savings are rough estimates and overlap between rules: do not add them up.

export const RULES = {
  polling: {
    title: "Polling loops re-read the whole context",
    fix: "Run long jobs with run_in_background and wait for the completion notice (or use Monitor) instead of sleep/until loops. token-saver's hook blocks long sleeps.",
  },
  longContext: {
    title: "Work kept going on a very large context",
    fix: "One chat per task: when a task is done, run /handoff, then /clear and continue from the handoff file. Every call re-reads the whole context.",
  },
  bigOutputs: {
    title: "Large tool outputs stayed in the context",
    fix: "Filter output (grep -n, head, tail, --quiet), read files by line range, and send wide searches to the scout subagent so only its summary comes back.",
  },
  idleCache: {
    title: "Prompt cache expired during pauses",
    fix: "The cache lives about 5 minutes. After a long pause the full context is written again: answer in one go, or /handoff + /clear before a break on a big context.",
  },
  manyCalls: {
    title: "Many model calls per message",
    fix: "Give the full task up front, delegate exploration and verification to a subagent, and lower effort for routine steps.",
  },
  compactions: {
    title: "The chat was compacted several times",
    fix: "Repeated compactions mean several tasks shared one chat. Split them: /handoff and a fresh chat per task keeps context small and summaries accurate.",
  },
  opusHeavy: {
    title: "Almost all spend on Opus",
    fix: "Use Sonnet for routine edits, tests and refactors (about half the price per token) and keep Opus for planning and hard bugs. Subagents can pin model: sonnet or haiku.",
  },
};

export function diagnose(s) {
  const f = [];
  const add = (rule, saving, evidence) => f.push({ rule, ...RULES[rule], saving: Math.max(0, saving || 0), evidence });
  const opus = s.models.opus || 0;

  if (s.pollCalls >= 5) add("polling", s.pollCost * 0.9, `${s.pollCalls} calls woke up only to check on a wait loop ($${s.pollCost.toFixed(2)})`);
  if (s.contextExcessCost > 0.15 * s.cost && s.peakCtx > 200_000)
    add("longContext", s.contextExcessCost * 0.6, `peak ${k(s.peakCtx)} tokens, average ${k(s.avgCtx)}; $${s.contextExcessCost.toFixed(2)} went to re-reading context above 150k`);
  if (s.bigResultCost > 1 || (s.bigResultCost > 0.05 * s.cost && s.bigResults >= 3))
    add("bigOutputs", s.bigResultCost * 0.7, `${s.bigResults} tool results over 20 KB (~${k(s.bigResultTokens)} tokens) kept in context, ~$${s.bigResultCost.toFixed(2)} to carry them`);
  if (s.idleRewriteCost > 1) add("idleCache", s.idleRewriteCost * 0.5, `${s.idleRewrites} full cache rewrites after pauses over 5 min ($${s.idleRewriteCost.toFixed(2)})`);
  if (s.callsPerPrompt > 20 && s.calls > 60) add("manyCalls", 0, `${s.callsPerPrompt.toFixed(1)} calls per message (${s.calls} calls, ${s.prompts} messages)`);
  if (s.compactions >= 2) add("compactions", 0, `${s.compactions} compactions`);
  if (opus > 0.9 * s.cost && s.cost > 5) add("opusHeavy", opus * 0.25, `$${opus.toFixed(2)} of $${s.cost.toFixed(2)} on Opus`);
  // Model choice is a preference, not a habit problem: list it last.
  return f.sort((a, b) => (a.rule === "opusHeavy") - (b.rule === "opusHeavy") || b.saving - a.saving);
}

/** Aggregate findings across sessions. */
export function summarizeFindings(sessions) {
  const agg = {};
  for (const s of sessions) {
    for (const x of s.findings) {
      const a = (agg[x.rule] ||= { rule: x.rule, title: x.title, fix: x.fix, sessions: 0, saving: 0 });
      a.sessions++;
      a.saving += x.saving;
    }
  }
  return Object.values(agg).sort((a, b) => (a.rule === "opusHeavy") - (b.rule === "opusHeavy") || b.saving - a.saving || b.sessions - a.sessions);
}

export function k(n) {
  return n >= 1e6 ? (n / 1e6).toFixed(1) + "M" : Math.round(n / 1000) + "k";
}
