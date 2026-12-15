#!/usr/bin/env node
// autopilot: works the backlog queue unattended, one item per fresh `claude -p`. Runs, turns and pause live in
// .claude/autopilot/autopilot.db; a readable log per day in .claude/autopilot/logs/.
import fs from "node:fs";
import path from "node:path";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { load } from "../lib/config.mjs";
import { open } from "../lib/store.mjs";
import { Runs, alive } from "../lib/runs.mjs";
import { Runner } from "../lib/runner.mjs";
import * as turn from "../lib/turn.mjs";
import * as tree from "../lib/tree.mjs";
import { parse, first } from "../lib/cli.mjs";
import { Efforts, check as checkEffort } from "../lib/effort.mjs";

const HELP = `autopilot <command>
  run [--turns N] [--model m] [--effort e] [--accounts a,b]   work the queue in this terminal (or under your process supervisor)
                                                 --effort: default for items without their own (backlog set <id> --effort)
  start [same options]                           the same, detached; output to .claude/autopilot/logs/autopilot.out
  dry                                            queue, the command of the first turn and whether the tree is clean; launches nothing
  smoke                                          launch test with haiku and a trivial prompt (~US$0.001); does not touch the queue
  status                                         the active run: desired vs real state, heartbeat, current item
  pause | stop                                   pause: ends after the current turn; stop: kills the current turn too
  runs [--last N]                                last runs
  report [run-id]                                turns of a run: line, status, minutes, tool turns, cost, model calls, peak context`;

const ago = (iso) => (iso ? `${Math.round((Date.now() - Date.parse(iso)) / 1000)} s ago` : "never");

async function main() {
  const [cmd, ...rest] = process.argv.slice(2);
  const { flags } = parse(rest);
  if (!cmd || cmd === "help" || flags.help) return console.log(HELP);
  const cfg = load();
  for (const [k, v] of [["turns", "turns"], ["model", "model"], ["effort", "effort"]]) if (typeof flags[k] === "string") cfg[v] = k === "turns" ? Number(flags[k]) : flags[k];
  if (typeof flags.accounts === "string") cfg.accounts = flags.accounts.split(",").map((s) => s.trim()).filter(Boolean);
  checkEffort(cfg.effort);
  checkEffort(cfg.effortMax);
  const runs = new Runs(cfg.db);
  const live = () => runs.active().filter((r) => {
    if (alive(r.pid)) return true;
    runs.end(r.id, "dead", "process gone without closing the run");
    return false;
  });
  switch (cmd) {
    case "run": {
      const busy = live();
      if (busy.length) throw new Error(`run ${busy[0].id} is already working (pid ${busy[0].pid}); \`autopilot status\``);
      const end = await new Runner(cfg, open(cfg), runs).main();
      process.exitCode = end === "error" ? 1 : 0;
      return;
    }
    case "start": {
      if (live().length) throw new Error("a run is already working; `autopilot status`");
      const log = path.join(cfg.home, "logs", "autopilot.out");
      const fd = fs.openSync(log, "a");
      const child = spawn(process.execPath, [fileURLToPath(import.meta.url), "run", ...rest], { cwd: cfg.root, detached: true, stdio: ["ignore", fd, fd], windowsHide: true });
      child.unref();
      // return once the run row exists, so a `pause` right after it is not lost
      for (let i = 0; i < 100 && !runs.active().some((r) => r.pid === child.pid); i++) await new Promise((r) => setTimeout(r, 100));
      const id = runs.active().find((r) => r.pid === child.pid)?.id;
      return console.log(id ? `run ${id} started (pid ${child.pid}); log ${log}` : `launched pid ${child.pid} but no run registered yet; see ${log}`);
    }
    case "dry": {
      const q = await open(cfg).queue();
      const ef = new Efforts(cfg.db);
      q.forEach((t) => console.log(`#${t.id} [${t.area || "-"}] {${ef.of(cfg, t.id)}} ${first(t)}`));
      if (q.length) console.log("\n" + turn.args(cfg, cfg.accounts[0], { effort: ef.of(cfg, q[0].id) }).flat().join(" "));
      const d = tree.dirty(cfg.root, cfg.ignoreDirty);
      return console.log(`\n${q.length} queued; clean tree: ${d?.length === 0}` + (d?.length ? `; dirty by an active session: ${tree.otherSessionActive(cfg.root, d, { exclude: runs.sessionIds() })}` : ""));
    }
    case "smoke": {
      const r = await turn.run(cfg, cfg.accounts[0], turn.buildPrompt(cfg, { id: 0 }, { name: "smoke" }), { model: "haiku", maxTurns: 3, effort: "low" });
      return console.log(r.line || `no final line: ${String(r.out.result).slice(-300)}`);
    }
    case "status": {
      const r = live()[0] || runs.last(1)[0];
      if (!r) return console.log("no runs yet");
      const taken = r.desired === "run" || (r.seen_at && r.desired_at && r.seen_at >= r.desired_at && ["paused", "done", "error"].includes(r.real));
      console.log(`run ${r.id} ${r.status} (pid ${r.pid}): real ${r.real}${r.item_id ? ` #${r.item_id}` : ""}, heartbeat ${ago(r.seen_at)}`);
      if (r.desired !== "run") console.log(`requested ${r.desired} ${ago(r.desired_at)}: ${taken ? "taken" : "waiting for a safe point"}`);
      return;
    }
    case "pause":
    case "stop": {
      const r = live()[0];
      if (!r) return console.log("nothing running");
      runs.request(r.id, cmd);
      return console.log(`run ${r.id}: ${cmd} requested; ${cmd === "pause" ? "it ends after the current turn" : "the current turn is killed within 15 s"}`);
    }
    case "runs":
      for (const r of runs.last(Number(flags.last) || 10)) {
        const t = runs.turns(r.id);
        const cost = t.reduce((s, x) => s + (x.cost_usd || 0), 0);
        console.log(`run ${r.id} ${r.started_at?.slice(0, 16)} ${r.status}: ${t.length} turns, US$ ${cost.toFixed(2)}${r.summary ? " - " + r.summary : ""}`);
      }
      return;
    case "report": {
      const id = Number(rest[0]) || runs.last(1)[0]?.id;
      const t = runs.turns(id);
      if (!t.length) return console.log(`run ${id}: no turns`);
      console.log("n  item  kind     effort  min  tools calls peak_ctx  cost   line");
      for (const x of t)
        console.log(`${String(x.n).padEnd(3)}${("#" + x.item_id).padEnd(6)}${x.kind.padEnd(9)}${(x.effort || "-").padEnd(7)}${String(x.minutes ?? "").padStart(4)} ${String(x.num_turns ?? "").padStart(5)} ${String(x.calls ?? "").padStart(5)} ${(x.peak_ctx ? Math.round(x.peak_ctx / 1000) + "k" : "-").padStart(8)} ${(x.cost_usd || 0).toFixed(2).padStart(6)}  ${(x.line || "(no line)").slice(0, 80)}`);
      const sum = (k) => t.reduce((s, x) => s + (x[k] || 0), 0);
      console.log(`total: ${t.length} turns, ${sum("minutes").toFixed(0)} min, US$ ${sum("cost_usd").toFixed(2)}, ${sum("calls")} model calls, max peak ${Math.round(Math.max(...t.map((x) => x.peak_ctx || 0)) / 1000)}k`);
      console.log("per-call detail of a turn: cc-cost session <session_id prefix> (cost-insights plugin)");
      return;
    }
    default:
      console.log(HELP);
      process.exitCode = 1;
  }
}

main().catch((e) => { console.error(`autopilot: ${e.message}`); process.exitCode = 1; });
