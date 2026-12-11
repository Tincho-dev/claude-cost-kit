#!/usr/bin/env node
// PostToolUse hook (Bash, PowerShell, Read): catch reading the same file piece by piece.
// Each piece is a whole call that re-sends the full context for a few dozen lines;
// reading the file once whole is usually cheaper than the second piece.
// Counts `sed -n A,Bp file`, `Get-Content file | Select -Skip/-First` and Read with offset/limit,
// per file and per session, and adds a note on the 2nd piece and again on the 5th.
import { readStdin, respond, isMain, STATE_DIR, loadState, saveState } from "./io.mjs";

const norm = (p) => p.replace(/^["']|["']$/g, "").replace(/\\/g, "/").toLowerCase().split("/").filter(Boolean).slice(-3).join("/");

export function partialReads(input) {
  const ti = input?.tool_input || {};
  if (input?.tool_name === "Read") {
    return ti.file_path && (ti.offset || ti.limit) ? [norm(ti.file_path)] : [];
  }
  const cmd = typeof ti.command === "string" ? ti.command : "";
  const out = [];
  for (const m of cmd.matchAll(/sed\s+-n\s+["']?\d+\s*,\s*\d+\s*p["']?\s+((?:"[^"]+"|'[^']+'|[^\s;|&]+))/g)) out.push(norm(m[1]));
  for (const m of cmd.matchAll(/Get-Content\s+((?:"[^"]+"|'[^']+'|[^\s;|]+))[^;\n]*\|\s*Select-Object\s+[^;\n]*-(?:Skip|Index)/gi)) out.push(norm(m[1]));
  return out;
}

export function check(input, dir = STATE_DIR) {
  const files = partialReads(input);
  if (!files.length) return null;
  const st = loadState(dir, "chunks", input.session_id);
  const hits = [];
  for (const f of files) {
    st[f] = (st[f] || 0) + 1;
    if (st[f] === 2 || st[f] === 5) hits.push(`${f} (${st[f]} pieces)`);
  }
  saveState(dir, "chunks", input.session_id, st);
  if (!hits.length) return null;
  return {
    hookSpecificOutput: {
      hookEventName: "PostToolUse",
      additionalContext:
        `token-saver: you are reading ${hits.join(", ")} by line ranges, one call per piece. ` +
        "If you will need more of it, read it whole once (cat / Read without offset) and work from that; " +
        "read several files in the same command or in parallel calls of one turn. Ranges are for files over ~800 lines.",
    },
  };
}

if (isMain(import.meta.url) && process.env.TOKEN_SAVER_OFF !== "1") {
  const out = check(await readStdin());
  if (out) respond(out);
}
