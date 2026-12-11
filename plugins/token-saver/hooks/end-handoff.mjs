#!/usr/bin/env node
// Stop hook: a big chat must not end with "want me to continue with X?".
// Answering that question keeps the work in a context that re-sends 300k tokens per call.
// When the context is over the threshold and the last reply ends with an offer or a question,
// the stop is blocked once with instructions to write the handoff and give a ready prompt
// for a fresh chat instead. Uses stop_hook_active so it never loops.
// Tune with TOKEN_SAVER_HANDOFF_AT (tokens, default TOKEN_SAVER_CTX_WARN or 150000).
import fs from "node:fs";
import { readStdin, respond, isMain } from "./io.mjs";
import { lastContext } from "./ctx-watch.mjs";

const AT = Number(process.env.TOKEN_SAVER_HANDOFF_AT || process.env.TOKEN_SAVER_CTX_WARN || 150000);
const ASKS = /(\?|¿[^?]*)\s*$/;

export function lastText(file) {
  try {
    const lines = fs.readFileSync(file, "utf8").split("\n").slice(-400);
    for (let i = lines.length - 1; i >= 0; i--) {
      if (!lines[i].includes('"assistant"')) continue;
      let r; try { r = JSON.parse(lines[i]); } catch { continue; }
      const t = (r?.message?.content || []).filter((x) => x.type === "text").map((x) => x.text).join("\n").trim();
      if (r?.type === "assistant" && t) return t;
    }
  } catch {}
  return "";
}

export function check(input) {
  if (!input || input.stop_hook_active) return null;
  const file = input.transcript_path || "";
  if (lastContext(file) < AT) return null;
  const text = (input.last_assistant_message || lastText(file)).trim();
  if (!ASKS.test(text.split("\n").filter(Boolean).slice(-2).join(" "))) return null;
  return {
    decision: "block",
    reason:
      "token-saver: the context is large, so do not end by asking whether to continue. Answering here would keep " +
      "re-sending it on every call. Instead: (1) write the handoff as the handoff skill says (spec section or " +
      ".claude/handoff/<date>-<topic>.md: goal, done, state, decisions, next steps, verify, gotchas); " +
      "(2) end your reply with, in the user's language: 'Cerrá esta sesión' and ONE fenced prompt ready to paste in a " +
      "fresh chat that points to that file and lists the next steps ready to execute: for each one the file (path:line or " +
      "function) and the change in one line, plus what was already searched and ruled out, so the fresh chat writes from its " +
      "first calls instead of searching again (up to ~20 lines is fine). Anything that needs the user's explicit " +
      "approval (an outward action, a decision) goes inside that prompt as an explicit line the user keeps or deletes " +
      "before pasting, not as a question here.",
  };
}

if (isMain(import.meta.url) && process.env.TOKEN_SAVER_OFF !== "1") {
  const out = check(await readStdin());
  if (out) respond(out);
}
