// One autopilot turn: a fresh `claude -p` (clean context, no coordinator) with the item prompt; returns its final line and JSON.
import { spawn, execFileSync } from "node:child_process";
import path from "node:path";
import { PLUGIN, prompt, readIf, today } from "./config.mjs";

// Final line words; the Spanish ones keep older project prompts working.
const WORDS = { DONE: "DONE", NEXT: "NEXT", BLOCKED: "BLOCKED", WAIT: "WAIT", HECHO: "DONE", SIGUE: "NEXT", BLOQUEADO: "BLOCKED", ESPERA: "WAIT" };

export function finalLine(result) {
  const lines = String(result || "").trim().split("\n").reverse();
  const l = lines.find((x) => WORDS[x.trim().split(" ")[0]]);
  if (!l) return null;
  const [w, ...rest] = l.trim().split(" ");
  return [WORDS[w], ...rest].join(" ");
}

export function buildPrompt(cfg, item, { name = "item", cont, next, foreign } = {}) {
  const backlog = `node "${path.join(PLUGIN, "bin", "backlog.mjs")}"`;
  const fields = Object.fromEntries(["id", "title", "kind", "area", "ref", "text"].filter((k) => item[k] != null).map((k) => [k, item[k]]));
  const fill = (t, extra = {}) => Object.entries({ id: item.id, date: today(), backlog, ...extra })
    .reduce((s, [k, v]) => s.replaceAll(`{${k}}`, String(v)), t);
  let text = fill(prompt(cfg, name), { item: JSON.stringify(fields, null, 1), rules: readIf(cfg, cfg.rules).trim() });
  if (cont) text += fill(prompt(cfg, "continue"), { reason: cont.replace(/\n/g, " ").slice(-400) });
  if (next) text += fill(prompt(cfg, "next"), { reason: next.replace(/\n/g, " ").slice(-600) });
  if (foreign?.length) text += fill(prompt(cfg, "foreign"), { files: foreign.join("\n") });
  return text;
}

export function args(cfg, account, { model = cfg.model, maxTurns = cfg.maxTurns, effort = cfg.effort } = {}) {
  const a = ["-p", "--model", model, ...(effort ? ["--effort", effort] : []), "--permission-mode", cfg.permissionMode, "--output-format", "json", "--max-turns", String(maxTurns),
    "--settings", cfg.permissions ? path.resolve(cfg.root, cfg.permissions) : path.join(PLUGIN, "permissions.json")];
  if (!cfg.persistSessions) a.push("--no-session-persistence");
  return [account, a];
}

const quote = (s) => (/[\s"&|<>^()]/.test(s) ? `"${s.replace(/"/g, '\\"')}"` : s);

function kill(child) {
  if (process.platform === "win32") {
    try { execFileSync("taskkill", ["/T", "/F", "/PID", String(child.pid)], { stdio: "ignore" }); } catch {}
  } else child.kill("SIGTERM");
}

// Runs the turn; `tick` is called every 15 s and may return "stop" to kill it.
export function run(cfg, account, text, { model, maxTurns, effort, tick } = {}) {
  const [cmd, a] = args(cfg, account, { model, maxTurns, effort });
  const win = process.platform === "win32";
  return new Promise((resolve) => {
    const child = spawn(win ? [cmd, ...a].map(quote).join(" ") : cmd, win ? [] : a, { cwd: cfg.root, shell: win, windowsHide: true });
    let out = "", err = "", why = null;
    child.stdout.on("data", (d) => (out += d));
    child.stderr.on("data", (d) => (err += d));
    child.on("error", (e) => (err += String(e)));
    const timer = setTimeout(() => { why = `cap of ${cfg.minutes} min`; kill(child); }, cfg.minutes * 60000);
    const beat = setInterval(() => { if (tick?.() === "stop") { why = "stopped"; kill(child); } }, 15000);
    child.stdin.end(text);
    child.on("close", () => {
      clearTimeout(timer);
      clearInterval(beat);
      let json = { is_error: true, result: why || (out + err).slice(-800) };
      if (!why) for (const l of out.split("\n").reverse()) { try { json = JSON.parse(l); break; } catch {} } // hooks may print before
      resolve({ line: finalLine(json.result), out: json });
    });
  });
}
