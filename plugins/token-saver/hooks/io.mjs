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
