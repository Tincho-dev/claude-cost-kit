// Project config: `.claude/autopilot.json` (versioned, optional) over the defaults. Data (database, logs, plans) lives in
// `.claude/autopilot/`, which ignores itself in git. AUTOPILOT_HOME moves the data folder.
import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";

export const PLUGIN = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

export const DEFAULTS = {
  backlog: { type: "sqlite" },      // or { type: "http", url, tokenFile | tokenEnv, statusMap, items, queueOrder }
  accounts: ["claude"],             // launchers in priority order: on a usage limit the next one is used
  model: "opus",
  effort: "low",                   // --effort of a turn when the item has none (`backlog set <id> --effort medium`)
  effortMax: "medium",              // a turn that fails or ends BLOCKED raises its item one level, up to this
  permissionMode: "auto",
  maxTurns: 150,                    // tool turns per autopilot turn
  minutes: 90,                      // hard cap per turn
  turns: 12,                        // turns per run
  sameItemMax: 4,                   // NEXT on the same item at most this many turns in a row
  waitForeignMin: 20,               // wait for another session to clean the tree before going on beside it
  limitWaitMin: 30,                 // wait on a usage limit whose message has no reset time
  ignoreDirty: [".claude/"],        // dirty paths that do not count (handoffs, settings)
  persistSessions: true,            // keep transcripts so `autopilot report` and cc-cost can measure context per turn
  rules: ".claude/autopilot-rules.md",          // project rules appended to the item prompt (verification, forbidden areas)
  triageContext: ".claude/triage-context.md",   // project facts that make items obsolete, read by /triage
  afterRun: null,                   // shell command run at the end of a run; its last line goes to the log
  prompts: {},                      // { item, next, continue, foreign, cleanup, smoke }: project overrides
  permissions: null,                // settings file with the deny list; default: the plugin's
};

export function repoRoot(cwd = process.cwd()) {
  try {
    return path.resolve(execFileSync("git", ["rev-parse", "--show-toplevel"], { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim());
  } catch {
    return path.resolve(cwd);
  }
}

export function load(cwd) {
  const root = repoRoot(cwd);
  let file = {};
  const f = path.join(root, ".claude", "autopilot.json");
  if (fs.existsSync(f)) file = JSON.parse(fs.readFileSync(f, "utf8"));
  const cfg = { ...DEFAULTS, ...file, backlog: { ...DEFAULTS.backlog, ...(file.backlog || {}) }, prompts: { ...(file.prompts || {}) } };
  cfg.root = root;
  cfg.home = path.resolve(process.env.AUTOPILOT_HOME || path.join(root, ".claude", "autopilot"));
  fs.mkdirSync(path.join(cfg.home, "logs"), { recursive: true });
  const gi = path.join(cfg.home, ".gitignore");
  if (!fs.existsSync(gi)) fs.writeFileSync(gi, "*\n");
  cfg.db = path.join(cfg.home, "autopilot.db");
  return cfg;
}

export function prompt(cfg, name) {
  const own = cfg.prompts[name] && path.resolve(cfg.root, cfg.prompts[name]);
  return fs.readFileSync(own || path.join(PLUGIN, "prompts", `${name}.md`), "utf8");
}

export function readIf(cfg, rel) {
  const f = rel && path.resolve(cfg.root, rel);
  return f && fs.existsSync(f) ? fs.readFileSync(f, "utf8") : "";
}

export const today = (d = new Date()) => `${String(d.getDate()).padStart(2, "0")}/${String(d.getMonth() + 1).padStart(2, "0")}/${d.getFullYear()}`;
