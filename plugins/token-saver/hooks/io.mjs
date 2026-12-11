// Shared stdin/stdout helpers for the hooks. A hook must never break a tool call:
// on any parse problem it does nothing and exits 0.
export async function readStdin() {
  if (process.stdin.isTTY) return {};
  let data = "";
  for await (const chunk of process.stdin) data += chunk;
  try { return JSON.parse(data || "{}"); } catch { return {}; }
}

export function respond(obj) {
  process.stdout.write(JSON.stringify(obj));
}

// True when the file is run as a hook, false when imported by tests.
import { pathToFileURL } from "node:url";
export function isMain(url) {
  return process.argv[1] && url === pathToFileURL(process.argv[1]).href;
}

// Small per-session state for hooks that warn once (keyed by session_id, kept in the temp dir).
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
export const STATE_DIR = path.join(os.tmpdir(), "token-saver", "state");
export function loadState(dir, name, sessionId) {
  try { return JSON.parse(fs.readFileSync(path.join(dir, `${name}-${safe(sessionId)}.json`), "utf8")); } catch { return {}; }
}
export function saveState(dir, name, sessionId, obj) {
  try {
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, `${name}-${safe(sessionId)}.json`), JSON.stringify(obj));
  } catch {}
}
const safe = (s) => String(s || "nosession").replace(/[^\w-]/g, "");
