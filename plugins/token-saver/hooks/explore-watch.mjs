#!/usr/bin/env node
// PostToolUse hook (all tools): catch a chat that keeps reading and never writes.
// A task chat that explores for 50k tokens before its first edit pays that context on every later
// call, and may hit the handoff threshold before changing anything. When the context has grown by
// TOKEN_SAVER_EXPLORE tokens (default 40000) since the chat started and no file was changed yet,
// the model gets one note per step: write with what it knows, batch the rest, or hand wide reads
// to a subagent. Research-only chats can ignore it. TOKEN_SAVER_OFF=1 disables it.
import { readStdin, respond, isMain, STATE_DIR, loadState, saveState } from "./io.mjs";
import { lastContext } from "./ctx-watch.mjs";

const STEP = Number(process.env.TOKEN_SAVER_EXPLORE || 40000);
const WRITE_TOOLS = new Set(["Edit", "MultiEdit", "Write", "NotebookEdit"]);
const WRITE_CMD = /\.write\(|write_text\(|writeFileSync|Set-Content|Add-Content|Out-File|\bsed\s+-i\b|\bgit\s+(commit|apply)\b|\bcat\s*>\s*[^\s&>]|\btee\s+[^-\s]/;

export function writes(input) {
  if (WRITE_TOOLS.has(input?.tool_name)) return true;
  const cmd = input?.tool_input?.command;
  return typeof cmd === "string" && WRITE_CMD.test(cmd);
}

export function check(input, dir = STATE_DIR) {
  if (!input?.session_id) return null;
  const st = loadState(dir, "explore", input.session_id);
  if (st.wrote) return null;
  if (writes(input)) { saveState(dir, "explore", input.session_id, { ...st, wrote: true }); return null; }
  const ctx = lastContext(input.transcript_path || "");
  if (!ctx) return null;
  if (st.start === undefined) { saveState(dir, "explore", input.session_id, { start: ctx }); return null; }
  const band = Math.floor((ctx - st.start) / STEP);
  if (band < 1 || band <= (st.band || 0)) return null;
  saveState(dir, "explore", input.session_id, { ...st, band });
  const k = Math.round((ctx - st.start) / 1000);
  return {
    hookSpecificOutput: {
      hookEventName: "PostToolUse",
      additionalContext:
        `token-saver: ~${k}k tokens read since this chat started and no file changed yet. ` +
        "If the task is to change code and you already know where (the handoff or your reads say it), write the change now " +
        "and verify after. Make any remaining reading ONE batched command, or send wide searches to a subagent (scout / Explore). " +
        "If this chat is only research or an answer, ignore this note.",
    },
  };
}

if (isMain(import.meta.url) && process.env.TOKEN_SAVER_OFF !== "1") {
  const out = check(await readStdin());
  if (out) respond(out);
}
