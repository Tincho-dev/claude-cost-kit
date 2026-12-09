#!/usr/bin/env node
// PostToolUse hook (Bash, PowerShell): keep huge command output out of the context.
// Anything in the context is re-read on every later call until the next compaction,
// so a 100 KB log costs far more than the call that produced it.
// The full output is saved to a temp file the model can grep instead of re-running.
// Tune with TOKEN_SAVER_MAX_OUTPUT (characters, default 30000). TOKEN_SAVER_OFF=1 disables it.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { readStdin, respond, isMain } from "./io.mjs";

const MAX = Number(process.env.TOKEN_SAVER_MAX_OUTPUT || 30000);
const HEAD = Math.round(MAX * 0.4);
const TAIL = Math.round(MAX * 0.3);

function cut(text, file) {
  if (typeof text !== "string" || text.length <= HEAD + TAIL) return text;
  const lines = text.split("\n").length;
  return (
    text.slice(0, HEAD) +
    `\n\n[token-saver: ${text.length.toLocaleString("en-US")} chars / ${lines} lines, middle part removed. ` +
    `Full output: ${file} . Search it with grep -n or read a line range instead of re-running the command.]\n\n` +
    text.slice(-TAIL)
  );
}

export function check(input, saveDir = path.join(os.tmpdir(), "token-saver")) {
  const r = input?.tool_response;
  if (!r || typeof r !== "object" || typeof r.stdout !== "string") return null;
  const total = r.stdout.length + (typeof r.stderr === "string" ? r.stderr.length : 0);
  if (total <= MAX || r.isImage) return null;

  fs.mkdirSync(saveDir, { recursive: true });
  const file = path.join(saveDir, `${(input.tool_use_id || Date.now().toString(36)).replace(/[^\w-]/g, "")}.txt`);
  fs.writeFileSync(file, `$ ${input.tool_input?.command ?? ""}\n\n--- stdout ---\n${r.stdout}\n--- stderr ---\n${r.stderr ?? ""}`);

  return {
    hookSpecificOutput: {
      hookEventName: "PostToolUse",
      updatedToolOutput: { ...r, stdout: cut(r.stdout, file), stderr: cut(r.stderr ?? "", file) },
    },
  };
}

if (isMain(import.meta.url) && process.env.TOKEN_SAVER_OFF !== "1") {
  const out = check(await readStdin());
  if (out) respond(out);
}
