// The autopilot loop: works the backlog queue one item per fresh `claude -p`, records every run and turn in the database,
// and stops at a safe point when the run row asks for it (pause/stop), the queue is empty, the turn cap is reached, the tree
// cannot be cleaned, or two turns in a row fail. A NEXT keeps the same item for up to `sameItemMax` turns (the line is the handoff).
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execSync } from "node:child_process";
import { today } from "./config.mjs";
import * as tree from "./tree.mjs";
import * as limit from "./limit.mjs";
import * as turn from "./turn.mjs";
import { Efforts, raise } from "./effort.mjs";

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const hhmm = (d) => d.toTimeString().slice(0, 5);

export class Runner {
  constructor(cfg, store, runs, opts = {}) {
    Object.assign(this, { cfg, store, runs, opts });
    this.md = path.join(cfg.home, "logs", `autopilot-${new Date().toISOString().slice(0, 10)}.md`);
    this.accounts = new limit.Accounts(cfg.accounts);
    this.efforts = new Efforts(cfg.db);
  }
  note(s) { fs.appendFileSync(this.md, s + "\n"); if (!this.opts.quiet) console.log(s); }
  stopped() { return this.runs.desired(this.id) !== "run"; }
  dirty() { return tree.dirty(this.cfg.root, this.cfg.ignoreDirty); }
  foreignActive(files) { return tree.otherSessionActive(this.cfg.root, files, { exclude: this.runs.sessionIds() }); }

  async waitUntil(when) { // false when a pause/stop is requested meanwhile
    while (when - Date.now() > 0) {
      if (this.stopped()) return false;
      this.runs.beat(this.id, "waiting", this.item);
      await sleep(Math.min(60000, when - Date.now()));
    }
    return true;
  }

  async waitClean(min) {
    const end = Date.now() + min * 60000;
    while (this.dirty()?.length && Date.now() < end && !this.stopped()) {
      this.runs.beat(this.id, "waiting-tree", null);
      await sleep(60000);
    }
    return this.dirty()?.length === 0;
  }

  // One turn with a free account; on a usage limit it waits for the reset, and a cut turn with uncommitted work is continued.
  async turn(n, item, { name = "item", foreign, next } = {}) {
    let cont = null;
    for (;;) {
      const acc = this.accounts.free(new Date());
      if (!acc) {
        const [who, when] = this.accounts.next();
        this.note(`- usage limit on every account, waiting until ${hhmm(when)} (${who})`);
        if (!(await this.waitUntil(when))) return { line: null, out: { is_error: true, result: "paused while waiting for the limit" } };
        continue;
      }
      const before = new Set(this.dirty() || []);
      const started = new Date();
      this.item = item.id;
      this.runs.beat(this.id, "turn", item.id);
      const text = turn.buildPrompt(this.cfg, item, { name, cont, next, foreign });
      const effort = this.efforts.of(this.cfg, item.id);
      const r = await turn.run(this.cfg, acc, text, { effort, ...this.opts.turnOpts, tick: () => (this.runs.beat(this.id, "turn", item.id), this.runs.desired(this.id)) });
      const res = String(r.out.result ?? "");
      const st = r.out.session_id && this.cfg.persistSessions ? tree.sessionStats(this.cfg.root, r.out.session_id) : null;
      const u = r.out.usage || {};
      this.runs.turn({
        run_id: this.id, n, item_id: item.id, kind: name, account: acc, started_at: started.toISOString(), ended_at: new Date().toISOString(),
        minutes: Math.round((Date.now() - started) / 6000) / 10, line: r.line, num_turns: r.out.num_turns, cost_usd: r.out.total_cost_usd,
        session_id: r.out.session_id, calls: st?.calls, peak_ctx: st?.peak_ctx,
        tokens_in: (u.input_tokens || 0) + (u.cache_read_input_tokens || 0) + (u.cache_creation_input_tokens || 0), tokens_out: u.output_tokens,
        result_tail: res.slice(-500), effort,
      });
      r.acc = acc;
      r.peak = st?.peak_ctx;
      r.effort = effort;
      if (r.line || !limit.isLimit(res)) return r;
      const when = limit.backAt(res, new Date(), this.cfg.limitWaitMin);
      this.accounts.exhaust(acc, when);
      const fresh = (this.dirty() || []).filter((f) => !before.has(f)); // what the cut turn left, not other sessions' files
      if (fresh.length) cont = res;
      this.note(`- usage limit on ${acc}, back at ${hhmm(when)}` + (cont ? `; #${item.id} was left half-done and a new session continues it` : ""));
    }
  }

  async main() {
    const { cfg, store } = this;
    this.id = this.runs.start(process.pid, os.hostname(), { turns: cfg.turns, model: cfg.model, effort: cfg.effort, effortMax: cfg.effortMax, accounts: cfg.accounts });
    const q0 = await store.queue();
    this.note(`\n## ${hhmm(new Date())} run ${this.id} starts: ${q0.length} queued, cap ${cfg.turns} turns`);
    let fails = 0, end = "done", following = null;
    const skipped = new Set(); // items that answered WAIT in this run
    for (let n = 1; n <= cfg.turns; n++) {
      if (this.stopped()) { end = "paused"; this.note("- paused (requested from `autopilot pause`)"); break; }
      let foreign = null;
      const dirty = this.dirty();
      if (dirty === null) { end = "error"; this.note("- stops: git status failed"); break; }
      if (dirty.length) {
        if (!this.foreignActive(dirty)) {
          this.note(`- tree with ${dirty.length} uncommitted changes and no active session: cleanup turn`);
          const c = await this.turn(n, { id: 0 }, { name: "cleanup" });
          this.note(`- cleanup: ${c.line || "no final line"} (${c.acc})`);
          if (this.dirty()?.length) { end = "error"; this.note("- stops: the cleanup did not leave the tree clean (check `git status`)"); break; }
        } else if (!(await this.waitClean(cfg.waitForeignMin))) {
          foreign = this.dirty() || [];
          this.note(`- another session has ${foreign.length} uncommitted changes (${foreign.slice(0, 5).join(", ")}): going on without touching them`);
        }
      }
      if (this.stopped()) { end = "paused"; this.note("- paused"); break; }
      const q = (await store.queue()).filter((t) => !skipped.has(t.id));
      if (!q.length) { this.note(skipped.size ? "- what is left in the queue waits for another session" : "- queue empty"); break; }
      const item = q.find((t) => following && t.id === following.id) || q[0];
      const next = following && item.id === following.id ? following.line : null;
      const streak = next ? following.streak + 1 : 1;
      following = null;
      const t0 = Date.now();
      const { line, out, acc, peak, effort } = await this.turn(n, item, { foreign, next });
      if (this.stopped() && !line) { end = "paused"; this.note(`- paused during the turn; #${item.id} stays as it is`); break; }
      const mins = Math.round((Date.now() - t0) / 60000);
      const stamp = `\n\n[autopilot ${today()}] `;
      if (line?.startsWith("WAIT")) {
        await store.update(item.id, { status: "queue", text: (item.text || "") + stamp + line });
        skipped.add(item.id);
        this.note(`- ${line.slice(0, 200)} -> stays queued, going on with the next`);
        continue;
      }
      const status = (await store.get(item.id))?.status;
      if (!line || status === "doing" || !status) {
        fails++;
        const why = String(out.result ?? "").slice(-300);
        const up = status && raise(effort, cfg.effortMax);
        if (up) { // retried right away one level up, before asking the user
          this.efforts.set(item.id, up, `turn at ${effort} did not finish`);
          await store.update(item.id, { status: "queue", text: (item.text || "") + stamp + `the turn at effort ${effort} did not finish, retry at ${up}: ${why}` });
          following = { id: item.id, line: `NEXT #${item.id} the turn at effort ${effort} did not finish: ${why.slice(-200)}`, streak };
          this.note(`- #${item.id} FAILED at ${effort} (${mins} min) -> retry at ${up}: ${JSON.stringify(why.slice(-200))}`);
        } else {
          await store.update(item.id, { status: "decide", text: (item.text || "") + stamp + `the turn did not finish: ${why}` });
          this.note(`- #${item.id} FAILED at ${effort} (${mins} min) -> decide: ${JSON.stringify(why.slice(-200))}`);
        }
        if (fails >= 2) { end = "error"; this.note("- stops: two turns in a row failed"); break; }
        continue;
      }
      fails = 0;
      if (line.startsWith("BLOCKED")) { // the user unblocks it; the next try goes one level up
        const up = raise(effort, cfg.effortMax);
        if (up) this.efforts.set(item.id, up, `BLOCKED at ${effort}`);
      }
      this.note(`- ${line} (${mins} min, ${out.num_turns} turns, ${acc}, effort ${effort}, US$ ${(out.total_cost_usd || 0).toFixed(2)}` +
        (peak ? `, peak ctx ${Math.round(peak / 1000)}k` : "") + `, status ${status})` + (next ? ` [streak ${streak}]` : ""));
      if (line.startsWith("NEXT") && status === "queue") {
        if (streak < cfg.sameItemMax) following = { id: item.id, line, streak };
        else this.note(`- #${item.id} had ${streak} turns in a row: on to the next in the queue`);
      }
    }
    if (cfg.afterRun) this.afterRun();
    this.note(`## ${hhmm(new Date())} run ${this.id} ends (${end})`);
    this.runs.end(this.id, end);
    return end;
  }

  afterRun() {
    try {
      const out = execSync(this.cfg.afterRun, { cwd: this.cfg.root, encoding: "utf8", timeout: 1800000, stdio: ["ignore", "pipe", "pipe"] });
      this.note(`- after run: ${out.trim().split("\n").pop()}`);
    } catch (e) {
      this.note(`- after run failed: ${String(e.message).slice(0, 300)}`);
    }
  }
}
