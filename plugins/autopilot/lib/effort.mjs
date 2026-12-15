// Reasoning effort per item (`claude -p --effort`), kept in the autopilot's own database: with an http backlog too, so the
// app's database is never touched. Small items go at the default (low); big ones, or ones a turn could not finish, one level up.
import { DatabaseSync } from "node:sqlite";

export const LEVELS = ["low", "medium", "high", "xhigh", "max"];

export function check(e) {
  if (!LEVELS.includes(e)) throw new Error(`unknown effort ${e} (${LEVELS.join(", ")})`);
  return e;
}

// The next level after a bad turn, or null when `cur` already reached `max`.
export function raise(cur, max) {
  const i = LEVELS.indexOf(cur), m = LEVELS.indexOf(max);
  return i >= 0 && i < m ? LEVELS[i + 1] : null;
}

export class Efforts {
  constructor(file) {
    this.db = new DatabaseSync(file);
    this.db.exec("CREATE TABLE IF NOT EXISTS efforts (item_id INTEGER PRIMARY KEY, effort TEXT NOT NULL, why TEXT, updated_at TEXT)");
  }
  get(id) { return this.db.prepare("SELECT effort FROM efforts WHERE item_id = ?").get(Number(id))?.effort || null; }
  set(id, effort, why = null) {
    check(effort);
    this.db.prepare(`INSERT INTO efforts (item_id, effort, why, updated_at) VALUES (?, ?, ?, datetime('now','localtime'))
      ON CONFLICT(item_id) DO UPDATE SET effort = excluded.effort, why = excluded.why, updated_at = excluded.updated_at`)
      .run(Number(id), effort, why);
  }
  // effort a turn of this item runs at
  of(cfg, id) { return this.get(id) || cfg.effort; }
}
