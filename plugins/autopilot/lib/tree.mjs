// Dirty git tree before a turn: is another Claude session working here, or is it left over from a cut turn?
// Another live session shows in its transcripts (<config>/projects/<slug>/*.jsonl, written while it lives) or in dirty files
// touched recently. Heuristic: a cloud session does not write here. The autopilot's own turns are excluded by session id.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";

export const SESSION_WINDOW = 60 * 60 * 1000;
export const FILE_WINDOW = 10 * 60 * 1000;

const gitStatus = (root) => execFileSync("git", ["--no-optional-locks", "status", "--porcelain"], { cwd: root, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] });

// Uncommitted paths, or null when git status keeps failing: one failure can be passing (another session using git, low memory).
export function dirty(root, ignore = [], { tries = 4, waitMs = 1500, status = gitStatus } = {}) {
  let out;
  for (let i = 1; out === undefined; i++) {
    try {
      out = status(root);
    } catch {
      if (i >= tries) return null;
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, waitMs);
    }
  }
  return out.split("\n").filter((l) => l.trim())
    .map((l) => l.slice(3).split(" -> ").pop().trim().replace(/^"|"$/g, ""))
    .filter((f) => !ignore.some((p) => f.startsWith(p)));
}

export const slug = (root) => path.resolve(root).replace(/[^A-Za-z0-9]/g, "-");

export function configDirs() {
  const home = os.homedir();
  const dirs = fs.readdirSync(home, { withFileTypes: true }).filter((d) => d.isDirectory() && d.name.startsWith(".claude")).map((d) => path.join(home, d.name));
  if (process.env.CLAUDE_CONFIG_DIR) dirs.push(path.resolve(process.env.CLAUDE_CONFIG_DIR));
  return [...new Set(dirs)];
}

export function projectDirs(root) {
  return configDirs().map((d) => path.join(d, "projects", slug(root))).filter((d) => fs.existsSync(d));
}

export function otherSessionActive(root, files, { exclude = new Set(), now = Date.now(), dirs } = {}) {
  for (const d of dirs || projectDirs(root)) {
    for (const f of fs.readdirSync(d)) {
      if (!f.endsWith(".jsonl") || exclude.has(f.slice(0, -6))) continue;
      if (now - fs.statSync(path.join(d, f)).mtimeMs < SESSION_WINDOW) return true;
    }
  }
  return files.some((f) => {
    try { return now - fs.statSync(path.join(root, f)).mtimeMs < FILE_WINDOW; } catch { return false; }
  });
}

// Context used by one session: model calls and the largest prompt (input + cache) of any call, from its transcript.
export function sessionStats(root, sessionId) {
  for (const d of projectDirs(root)) {
    const f = path.join(d, `${sessionId}.jsonl`);
    if (!fs.existsSync(f)) continue;
    let calls = 0, peak = 0, out = 0;
    const seen = new Set();
    for (const line of fs.readFileSync(f, "utf8").split("\n")) {
      if (!line.includes('"usage"')) continue;
      try {
        const j = JSON.parse(line);
        const u = j.message?.usage;
        if (j.type !== "assistant" || !u) continue;
        const key = j.message.id || j.uuid;
        if (seen.has(key)) continue; // one API call can be split over several lines
        seen.add(key);
        calls++;
        peak = Math.max(peak, (u.input_tokens || 0) + (u.cache_read_input_tokens || 0) + (u.cache_creation_input_tokens || 0));
        out += u.output_tokens || 0;
      } catch {}
    }
    return { calls, peak_ctx: peak, tokens_out: out };
  }
  return null;
}
