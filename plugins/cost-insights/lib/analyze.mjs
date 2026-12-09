// Reads Claude Code transcripts (~/.claude*/projects/**/*.jsonl) and builds
// per-session cost metrics plus the signals the diagnostics need.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import readline from "node:readline";
import { callCost, family } from "./pricing.mjs";

const POLL_RE = /\bsleep\s+\d|Start-Sleep|\buntil\b[\s\S]*?;\s*do\b|\bwhile\b[\s\S]*?;\s*do\b|timeout\s+\/t\s+\d/i;
const BIG_RESULT_CHARS = 20000;
const IDLE_MS = 5 * 60 * 1000;
const CONTEXT_COMFORT = 150_000;

/** Config dirs to scan: every ~/.claude* folder with a projects/ dir, plus CLAUDE_CONFIG_DIR and --dir values. */
export function findConfigDirs(extra = []) {
  const home = os.homedir();
  const dirs = new Set(extra.map((d) => path.resolve(d)));
  if (process.env.CLAUDE_CONFIG_DIR) for (const d of process.env.CLAUDE_CONFIG_DIR.split(/[,;]/)) if (d) dirs.add(path.resolve(d));
  if (!extra.length) {
    for (const name of fs.readdirSync(home)) {
      if (name.startsWith(".claude")) dirs.add(path.join(home, name));
    }
  }
  return [...dirs].filter((d) => fs.existsSync(path.join(d, "projects")));
}

/** List transcript files: main sessions and their subagent transcripts. */
export function listTranscripts(configDir) {
  const out = [];
  const root = path.join(configDir, "projects");
  for (const proj of fs.readdirSync(root, { withFileTypes: true })) {
    if (!proj.isDirectory()) continue;
    const pdir = path.join(root, proj.name);
    for (const ent of fs.readdirSync(pdir, { withFileTypes: true })) {
      if (ent.isFile() && ent.name.endsWith(".jsonl")) {
        out.push({ file: path.join(pdir, ent.name), projectDir: proj.name, sessionId: ent.name.slice(0, -6), sub: false });
      } else if (ent.isDirectory()) {
        const sdir = path.join(pdir, ent.name, "subagents");
        if (!fs.existsSync(sdir)) continue;
        for (const f of fs.readdirSync(sdir)) {
          if (f.endsWith(".jsonl")) out.push({ file: path.join(sdir, f), projectDir: proj.name, sessionId: ent.name, sub: true });
        }
      }
    }
  }
  return out;
}

function newSession(account, projectDir, sessionId) {
  return {
    account, projectDir, sessionId, project: null, cwd: null, title: null, customTitle: null,
    first: null, last: null, cost: 0, parts: { input: 0, cacheWrite: 0, cacheRead: 0, output: 0 },
    subagentCost: 0, subagentCalls: 0, calls: 0, prompts: 0, peakCtx: 0, ctxSum: 0, compactions: 0,
    models: {}, tools: {}, pollCalls: 0, pollCost: 0, bigResults: 0, bigResultTokens: 0, bigResultCost: 0,
    idleRewrites: 0, idleRewriteCost: 0, contextExcessCost: 0, crPrice: 0,
  };
}

function isPromptText(s) {
  return s && !s.startsWith("<") && !s.startsWith("This session is being continued") && !s.startsWith("[Request interrupted");
}

/** Parse one transcript file into session `s`. */
async function parseFile(t, s, priceFor, since) {
  const rl = readline.createInterface({ input: fs.createReadStream(t.file, { encoding: "utf8" }), crlfDelay: Infinity });
  const seen = new Set();
  const toolNames = new Map(); // tool_use_id -> name
  const polls = new Set();
  let pendingPoll = false;
  let lastTs = 0;
  const bigAt = []; // {callIdx, tokens}
  const compactAt = [];
  let callIdx = 0;

  for await (const line of rl) {
    if (line.length < 20) continue;
    let e;
    try { e = JSON.parse(line); } catch { continue; }
    const type = e.type;
    if (type === "custom-title" && e.customTitle) s.customTitle = e.customTitle;
    if (type === "system" && e.subtype === "compact_boundary") { s.compactions++; compactAt.push(callIdx); continue; }
    if (!s.cwd && e.cwd) s.cwd = e.cwd;
    const msg = e.message;
    if (!msg) continue;

    if (type === "user") {
      const c = msg.content;
      if (!t.sub && !e.isMeta && !e.isCompactSummary) {
        const text = typeof c === "string" ? c : Array.isArray(c) && !c.some((b) => b.type === "tool_result") ? c.filter((b) => b.type === "text").map((b) => b.text).join(" ") : null;
        if (isPromptText(text)) {
          s.prompts++;
          if (!s.title) s.title = text.replace(/\s+/g, " ").slice(0, 120);
        }
      }
      if (Array.isArray(c)) {
        for (const b of c) {
          if (b.type !== "tool_result") continue;
          if (polls.has(b.tool_use_id)) pendingPoll = true;
          const content = b.content;
          if (Array.isArray(content) && content.some((x) => x.type === "image")) continue;
          const size = typeof content === "string" ? content.length : JSON.stringify(content || "").length;
          if (size > BIG_RESULT_CHARS) {
            s.bigResults++;
            const tokens = Math.round(size / 4);
            s.bigResultTokens += tokens;
            bigAt.push({ callIdx, tokens });
          }
        }
      }
      continue;
    }

    if (type !== "assistant") continue;
    for (const b of msg.content || []) {
      if (b?.type !== "tool_use") continue;
      s.tools[b.name] = (s.tools[b.name] || 0) + 1;
      toolNames.set(b.id, b.name);
      const cmd = b.input?.command;
      if ((b.name === "Bash" || b.name === "PowerShell") && typeof cmd === "string" && !b.input.run_in_background && POLL_RE.test(cmd)) polls.add(b.id);
    }
    const u = msg.usage;
    const p = priceFor(msg.model);
    if (!u || !p) continue;
    const key = `${msg.id}|${e.requestId}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const ts = Date.parse(e.timestamp) || 0;
    if (since && ts && ts < since) { lastTs = ts; continue; }

    const parts = callCost(u, p);
    const cost = parts.input + parts.cacheWrite + parts.cacheRead + parts.output;
    for (const k in parts) s.parts[k] += parts[k];
    s.cost += cost;
    s.calls++;
    callIdx++;
    const fam = family(msg.model);
    s.models[fam] = (s.models[fam] || 0) + cost;
    s.crPrice = Math.max(s.crPrice, p.r);
    if (t.sub) { s.subagentCost += cost; s.subagentCalls++; }

    const ctx = (u.input_tokens || 0) + (u.cache_creation_input_tokens || 0) + (u.cache_read_input_tokens || 0);
    if (!t.sub) {
      s.peakCtx = Math.max(s.peakCtx, ctx);
      s.ctxSum += ctx;
      if (ctx > CONTEXT_COMFORT) s.contextExcessCost += ((ctx - CONTEXT_COMFORT) * p.r) / 1e6;
    }
    if (pendingPoll) { s.pollCalls++; s.pollCost += cost; pendingPoll = false; }
    // Cache expired after a pause: a big cache write right after >5 min idle.
    if (lastTs && ts - lastTs > IDLE_MS && (u.cache_creation_input_tokens || 0) > 50_000) {
      s.idleRewrites++;
      s.idleRewriteCost += parts.cacheWrite - ((u.cache_creation_input_tokens || 0) * p.r) / 1e6;
    }
    if (ts) {
      lastTs = ts;
      if (!s.first || ts < s.first) s.first = ts;
      if (!s.last || ts > s.last) s.last = ts;
    }
  }

  // A big tool result is re-read on every later call until the next compaction.
  for (const b of bigAt) {
    const nextCompact = compactAt.find((c) => c > b.callIdx) ?? callIdx;
    s.bigResultCost += (b.tokens * (s.crPrice || 0.2) * Math.max(0, nextCompact - b.callIdx)) / 1e6;
  }
}

/** Analyze every transcript. opts: { dirs, priceFor, sinceDays, onProgress } */
export async function analyze({ dirs, priceFor, sinceDays, onProgress }) {
  const since = sinceDays ? Date.now() - sinceDays * 86400_000 : 0;
  const sessions = new Map();
  const jobs = [];
  for (const dir of dirs) {
    const account = path.basename(dir);
    for (const t of listTranscripts(dir)) jobs.push({ ...t, account });
  }
  let done = 0;
  for (const t of jobs) {
    const key = `${t.account}|${t.projectDir}|${t.sessionId}`;
    if (!sessions.has(key)) sessions.set(key, newSession(t.account, t.projectDir, t.sessionId));
    await parseFile(t, sessions.get(key), priceFor, since);
    onProgress?.(++done, jobs.length);
  }
  const list = [...sessions.values()].filter((s) => s.calls > 0);
  for (const s of list) {
    s.project = s.cwd ? s.cwd.replace(/\\/g, "/").split("/").filter(Boolean).slice(-2).join("/") : s.projectDir;
    if (s.customTitle && !s.title) s.title = s.customTitle;
    s.avgCtx = s.calls - s.subagentCalls ? s.ctxSum / (s.calls - s.subagentCalls) : 0;
    s.callsPerPrompt = s.prompts ? (s.calls - s.subagentCalls) / s.prompts : s.calls;
  }
  return list.sort((a, b) => b.cost - a.cost);
}

export function groupByProject(sessions) {
  const m = new Map();
  for (const s of sessions) {
    const k = `${s.account}|${s.project}`;
    const g = m.get(k) || { account: s.account, project: s.project, cost: 0, sessions: 0, parts: { input: 0, cacheWrite: 0, cacheRead: 0, output: 0 } };
    g.cost += s.cost;
    g.sessions++;
    for (const p in g.parts) g.parts[p] += s.parts[p];
    m.set(k, g);
  }
  return [...m.values()].sort((a, b) => b.cost - a.cost);
}
