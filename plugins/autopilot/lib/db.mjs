// Opens a local SQLite database. The runner, `autopilot status` and `backlog` use the same file at once: a busy
// database is waited for instead of failing with "database is locked" (which used to kill a run).
import { DatabaseSync } from "node:sqlite";

export const BUSY_MS = 10000;

export function openDb(file) {
  const db = new DatabaseSync(file);
  db.exec(`PRAGMA busy_timeout = ${BUSY_MS}`);
  return db;
}
