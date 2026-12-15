// Runs and turns of the autopilot in the local database: the one source for "is it running, what did it do, pause it".
// Pause/stop is a desired state in the run row; the runner reports its real state and a heartbeat, so `status` can tell
// whether the request was taken (seen_at after desired_at) and whether a run died without closing.
import { DatabaseSync } from "node:sqlite";

const SCHEMA = `
CREATE TABLE IF NOT EXISTS runs (id INTEGER PRIMARY KEY, started_at TEXT, ended_at TEXT, pid INTEGER, host TEXT,
  status TEXT, desired TEXT DEFAULT 'run', desired_at TEXT, real TEXT, item_id INTEGER, seen_at TEXT, args TEXT, summary TEXT);
CREATE TABLE IF NOT EXISTS turns (id INTEGER PRIMARY KEY, run_id INTEGER, n INTEGER, item_id INTEGER, kind TEXT, account TEXT,
  started_at TEXT, ended_at TEXT, minutes REAL, line TEXT, status_after TEXT, num_turns INTEGER, cost_usd REAL,
  session_id TEXT, calls INTEGER, peak_ctx INTEGER, tokens_in INTEGER, tokens_out INTEGER, result_tail TEXT, effort TEXT);`;

const now = () => new Date().toISOString();

export class Runs {
  constructor(file) {
    this.db = new DatabaseSync(file);
    this.db.exec(SCHEMA);
    try { this.db.exec("ALTER TABLE turns ADD COLUMN effort TEXT"); } catch {} // databases from 0.1.0
  }
  start(pid, host, args) {
    const r = this.db.prepare("INSERT INTO runs (started_at, pid, host, status, real, seen_at, args) VALUES (?, ?, ?, 'running', 'starting', ?, ?)")
      .run(now(), pid, host, now(), JSON.stringify(args));
    return Number(r.lastInsertRowid);
  }
  beat(id, real, itemId) {
    this.db.prepare("UPDATE runs SET real = ?, item_id = ?, seen_at = ? WHERE id = ?").run(real, itemId ?? null, now(), id);
  }
  desired(id) { return this.db.prepare("SELECT desired FROM runs WHERE id = ?").get(id)?.desired || "run"; }
  request(id, desired) { this.db.prepare("UPDATE runs SET desired = ?, desired_at = ? WHERE id = ?").run(desired, now(), id); }
  end(id, status, summary) {
    this.db.prepare("UPDATE runs SET status = ?, real = ?, ended_at = ?, seen_at = ?, summary = ? WHERE id = ?")
      .run(status, status, now(), now(), summary ?? null, id);
  }
  active() { return this.db.prepare("SELECT * FROM runs WHERE status = 'running' ORDER BY id DESC").all().map((r) => ({ ...r })); }
  last(n = 10) { return this.db.prepare("SELECT * FROM runs ORDER BY id DESC LIMIT ?").all(n).map((r) => ({ ...r })); }
  get(id) { const r = this.db.prepare("SELECT * FROM runs WHERE id = ?").get(id); return r ? { ...r } : null; }
  turn(t) {
    const keys = Object.keys(t);
    this.db.prepare(`INSERT INTO turns (${keys.join(", ")}) VALUES (${keys.map(() => "?").join(", ")})`).run(...keys.map((k) => t[k] ?? null));
  }
  turns(runId) { return this.db.prepare("SELECT * FROM turns WHERE run_id = ? ORDER BY id").all(runId).map((r) => ({ ...r })); }
  sessionIds() { return new Set(this.db.prepare("SELECT session_id FROM turns WHERE session_id IS NOT NULL").all().map((r) => r.session_id)); }
}

export function alive(pid) {
  try { process.kill(pid, 0); return true; } catch (e) { return e.code === "EPERM"; }
}
