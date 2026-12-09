#!/usr/bin/env node
// cc-cost: estimate what each Claude Code chat and project cost, and why.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";
import { analyze, findConfigDirs, groupByProject } from "../lib/analyze.mjs";
import { diagnose, summarizeFindings, k } from "../lib/diagnose.mjs";
import { loadPrices } from "../lib/pricing.mjs";
import { renderHtml } from "../lib/html.mjs";

const HELP = `cc-cost - estimated Claude Code spend per project and chat, with fixes

Usage:
  cc-cost [report] [options]      summary in the terminal + HTML report
  cc-cost session <id-prefix>     detail and findings for one chat

Options:
  --days <n>        only calls from the last n days
  --project <text>  only projects whose path contains <text>
  --dir <path>      config dir to scan (repeatable). Default: every ~/.claude* dir
  --top <n>         rows to print (default 10)
  --html <file>     where to write the HTML report (default ~/.cc-cost/report.html)
  --no-html         skip the HTML report
  --open            open the HTML report when done
  --json <file>     also write all metrics as JSON
  --prices <file>   JSON overrides: {"model-regex": [input, output, cacheRead]} in $/MTok

Costs are estimates at API list prices. On Pro/Max/Team seats your bill differs.`;

function parseArgs(argv) {
  const o = { cmd: "report", dirs: [], top: 10, html: path.join(os.homedir(), ".cc-cost", "report.html") };
  const rest = [];
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    const next = () => argv[++i];
    if (a === "-h" || a === "--help") o.help = true;
    else if (a === "--days") o.days = Number(next());
    else if (a === "--project") o.project = next();
    else if (a === "--dir") o.dirs.push(next());
    else if (a === "--top") o.top = Number(next());
    else if (a === "--html") o.html = next();
    else if (a === "--no-html") o.html = null;
    else if (a === "--open") o.open = true;
    else if (a === "--json") o.json = next();
    else if (a === "--prices") o.prices = next();
    else rest.push(a);
  }
  if (rest[0] === "session") { o.cmd = "session"; o.id = rest[1]; }
  else if (rest[0] && rest[0] !== "report") { o.cmd = "unknown"; o.bad = rest[0]; }
  return o;
}

const usd = (n) => "$" + n.toFixed(2);
const pad = (s, n) => String(s).padEnd(n).slice(0, n);
const lpad = (s, n) => String(s).padStart(n);

function openFile(file) {
  const [cmd, args] = process.platform === "win32" ? ["cmd", ["/c", "start", "", file]] : process.platform === "darwin" ? ["open", [file]] : ["xdg-open", [file]];
  spawn(cmd, args, { detached: true, stdio: "ignore" }).unref();
}

async function main() {
  const o = parseArgs(process.argv.slice(2));
  if (o.help) return console.log(HELP);
  if (o.cmd === "unknown") { console.error(`Unknown command: ${o.bad}\n\n${HELP}`); process.exit(2); }

  const dirs = findConfigDirs(o.dirs);
  if (!dirs.length) { console.error("No Claude Code config dir with a projects/ folder found. Use --dir <path>."); process.exit(1); }
  const priceFor = loadPrices(o.prices);
  const tty = process.stderr.isTTY;
  let sessions = await analyze({
    dirs, priceFor, sinceDays: o.days,
    onProgress: tty ? (d, n) => { if (d % 25 === 0 || d === n) process.stderr.write(`\rReading transcripts ${d}/${n}`); } : null,
  });
  if (tty) process.stderr.write("\r\x1b[K");
  if (o.project) sessions = sessions.filter((s) => (s.cwd || s.project).toLowerCase().includes(o.project.toLowerCase()));
  for (const s of sessions) s.findings = diagnose(s);

  if (o.cmd === "session") return printSession(sessions, o.id);

  const projects = groupByProject(sessions);
  const findings = summarizeFindings(sessions);
  const totals = { cost: 0, subagentCost: 0, parts: { input: 0, cacheWrite: 0, cacheRead: 0, output: 0 } };
  for (const s of sessions) {
    totals.cost += s.cost;
    totals.subagentCost += s.subagentCost;
    for (const p in totals.parts) totals.parts[p] += s.parts[p];
  }

  console.log(`Estimated spend: ${usd(totals.cost)} across ${sessions.length} chats (API list prices)`);
  console.log(`  cache reads ${usd(totals.parts.cacheRead)} · cache writes ${usd(totals.parts.cacheWrite)} · output ${usd(totals.parts.output)} · input ${usd(totals.parts.input)} · subagents ${usd(totals.subagentCost)}\n`);
  console.log("By project");
  for (const p of projects.slice(0, o.top)) console.log(`  ${lpad(usd(p.cost), 10)}  ${lpad(p.sessions, 4)} chats  ${p.project}  (${p.account})`);
  console.log("\nMost expensive chats");
  for (const s of sessions.slice(0, o.top)) {
    console.log(`  ${lpad(usd(s.cost), 9)}  ${s.sessionId.slice(0, 8)}  ${pad(s.project, 28)}  ${s.calls} calls, peak ${k(s.peakCtx)}  "${(s.title || "").slice(0, 60)}"`);
    if (s.findings[0]) console.log(`             -> ${s.findings.map((f) => f.title).join("; ")}`);
  }
  console.log("\nWhat to change first (savings overlap, do not add them up)");
  for (const f of findings) console.log(`  - ${f.title}: ${f.sessions} chats${f.saving ? `, ~${usd(f.saving)}` : ""}\n    ${f.fix}`);

  if (o.json) {
    fs.mkdirSync(path.dirname(path.resolve(o.json)), { recursive: true });
    fs.writeFileSync(o.json, JSON.stringify({ generated: new Date().toISOString(), totals, projects, findings, sessions }, null, 2));
    console.log(`\nJSON: ${path.resolve(o.json)}`);
  }
  if (o.html) {
    fs.mkdirSync(path.dirname(path.resolve(o.html)), { recursive: true });
    fs.writeFileSync(o.html, renderHtml({ sessions, projects, findings, totals, meta: { sessions: sessions.length, dirs, sinceDays: o.days } }));
    console.log(`\nHTML report: ${path.resolve(o.html)}`);
    if (o.open) openFile(path.resolve(o.html));
  }
}

function printSession(sessions, id) {
  if (!id) { console.error("Usage: cc-cost session <id-prefix>"); process.exit(2); }
  const s = sessions.find((x) => x.sessionId.startsWith(id));
  if (!s) { console.error(`No chat starts with ${id}`); process.exit(1); }
  console.log(`${s.title || s.sessionId}\n${s.account} · ${s.cwd || s.project} · ${s.sessionId}`);
  console.log(`Cost ${usd(s.cost)}: cache reads ${usd(s.parts.cacheRead)}, cache writes ${usd(s.parts.cacheWrite)}, output ${usd(s.parts.output)}, input ${usd(s.parts.input)}, subagents ${usd(s.subagentCost)}`);
  console.log(`${s.calls} calls for ${s.prompts} messages · peak context ${k(s.peakCtx)} · average ${k(s.avgCtx)} · ${s.compactions} compactions`);
  console.log(`Tools: ${Object.entries(s.tools).sort((a, b) => b[1] - a[1]).slice(0, 8).map(([n, c]) => `${n} ${c}`).join(", ")}`);
  console.log(`Models: ${Object.entries(s.models).map(([m, c]) => `${m} ${usd(c)}`).join(", ")}\n`);
  if (!s.findings.length) console.log("No findings.");
  for (const f of s.findings) console.log(`- ${f.title}${f.saving ? ` (~${usd(f.saving)})` : ""}\n  ${f.evidence}\n  Fix: ${f.fix}`);
}

main().catch((e) => { console.error(e); process.exit(1); });
