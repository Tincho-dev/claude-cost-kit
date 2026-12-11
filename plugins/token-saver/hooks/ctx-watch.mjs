#!/usr/bin/env node
// PostToolUse hook (all tools): tell the MODEL how big the context is.
// The status line warns the user, but the model never sees it and keeps working past 300k,
// where every call re-sends six times what it did at the start. Above the threshold it gets
// one note per step: finish the current step, commit and propose /handoff + a fresh chat.
// Only the tail of the transcript is read, so the hook stays fast on multi-MB transcripts.
// Tune with TOKEN_SAVER_CTX_WARN (tokens, default 150000) and TOKEN_SAVER_CTX_STEP (default 50000).
import fs from "node:fs";
import { readStdin, respond, isMain, STATE_DIR, loadState, saveState } from "./io.mjs";

const WARN = Number(process.env.TOKEN_SAVER_CTX_WARN || 150000);
const STEP = Number(process.env.TOKEN_SAVER_CTX_STEP || 50000);
const TAIL_BYTES = 512 * 1024;

export function lastContext(file) {
  let text;
  try {
    const fd = fs.openSync(file, "r");
    const size = fs.fstatSync(fd).size;
    const len = Math.min(size, TAIL_BYTES);
    const buf = Buffer.alloc(len);
    fs.readSync(fd, buf, 0, len, size - len);
    fs.closeSync(fd);
    text = buf.toString("utf8");
  } catch { return 0; }
  const lines = text.split("\n");
  for (let i = lines.length - 1; i >= 0; i--) {
    if (!lines[i].includes('"usage"')) continue;
    try {
      const u = JSON.parse(lines[i])?.message?.usage;
      if (u) return (u.input_tokens || 0) + (u.cache_creation_input_tokens || 0) + (u.cache_read_input_tokens || 0);
    } catch {}
  }
  return 0;
}

export function check(input, dir = STATE_DIR) {
  const ctx = lastContext(input?.transcript_path || "");
  if (ctx < WARN) return null;
  const band = Math.floor((ctx - WARN) / STEP);
  const st = loadState(dir, "ctx", input.session_id);
  if (st.band !== undefined && band <= st.band) return null;
  saveState(dir, "ctx", input.session_id, { band });
  const k = Math.round(ctx / 1000);
  return {
    hookSpecificOutput: {
      hookEventName: "PostToolUse",
      additionalContext:
        `token-saver: the context is ~${k}k tokens and every further call re-sends all of it. ` +
        "Finish the step you are on (verify, commit), then stop and propose /handoff + a fresh chat for what is left " +
        "instead of starting the next task here. Hand any remaining wide reading to a subagent (scout / Explore) " +
        "so only its summary enters this context.",
    },
  };
}

if (isMain(import.meta.url) && process.env.TOKEN_SAVER_OFF !== "1") {
  const out = check(await readStdin());
  if (out) respond(out);
}
