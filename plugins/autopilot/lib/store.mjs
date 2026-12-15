// Backlog stores with one async interface: list, get, create, update, queue, reorder.
// Generic statuses; the http store maps them to the remote ones with `statusMap`.
import { DatabaseSync } from "node:sqlite";
import fs from "node:fs";
import path from "node:path";

export const STATUSES = ["idea", "queue", "doing", "review", "decide", "done", "dropped"];
export const CLOSED = new Set(["done", "dropped"]);
const FIELDS = ["title", "text", "area", "kind", "ref", "status"];

export function open(cfg) {
  return cfg.backlog.type === "http" ? new HttpStore(cfg) : new SqliteStore(cfg.db);
}

export class SqliteStore {
  constructor(file) {
    this.db = new DatabaseSync(file);
    this.db.exec(`CREATE TABLE IF NOT EXISTS items (id INTEGER PRIMARY KEY, title TEXT, text TEXT, area TEXT, kind TEXT, ref TEXT,
      status TEXT NOT NULL DEFAULT 'idea', position REAL, created_at TEXT DEFAULT (datetime('now','localtime')), updated_at TEXT)`);
  }
  async list() { return this.db.prepare("SELECT * FROM items ORDER BY id").all().map((r) => ({ ...r })); }
  async get(id) { const r = this.db.prepare("SELECT * FROM items WHERE id = ?").get(Number(id)); return r ? { ...r } : null; }
  async create(body) {
    const b = { status: "idea", ...body };
    check(b.status);
    const r = this.db.prepare("INSERT INTO items (title, text, area, kind, ref, status) VALUES (?, ?, ?, ?, ?, ?)")
      .run(b.title ?? null, b.text ?? null, b.area ?? null, b.kind ?? null, b.ref ?? null, b.status);
    return this.get(Number(r.lastInsertRowid));
  }
  async update(id, patch) {
    const keys = FIELDS.filter((k) => k in patch);
    if (patch.status) check(patch.status);
    if (!keys.length) return this.get(id);
    this.db.prepare(`UPDATE items SET ${keys.map((k) => `${k} = ?`).join(", ")}, updated_at = datetime('now','localtime') WHERE id = ?`)
      .run(...keys.map((k) => patch[k]), Number(id));
    return this.get(id);
  }
  async queue() {
    return this.db.prepare("SELECT * FROM items WHERE status = 'queue' ORDER BY position IS NULL, position, id").all().map((r) => ({ ...r }));
  }
  async reorder(ids) {
    const st = this.db.prepare("UPDATE items SET position = ? WHERE id = ?");
    ids.forEach((id, i) => st.run(i + 1, Number(id)));
  }
}

function check(s) {
  if (!STATUSES.includes(s)) throw new Error(`unknown status ${s} (${STATUSES.join(", ")})`);
}

const WAITS = [5, 15, 30]; // seconds between retries when the API does not answer

// A REST backlog: GET items, GET items?status=, POST items, PATCH items/{id}, optional PUT queue order.
export class HttpStore {
  constructor(cfg) {
    const b = cfg.backlog;
    this.url = String(b.url).replace(/\/$/, "");
    this.items = b.items || "/todos";
    this.queueOrder = b.queueOrder || null; // { path, method, item: { extra fields per entry } }
    this.map = b.statusMap || {};
    this.back = Object.fromEntries(Object.entries(this.map).map(([k, v]) => [v, k]));
    const tf = b.tokenFile && path.resolve(cfg.root, b.tokenFile);
    this.token = b.tokenEnv ? process.env[b.tokenEnv] : tf && fs.existsSync(tf) ? fs.readFileSync(tf, "utf8").trim() : null;
  }
  async req(p, body, method = "GET") {
    for (const wait of [...WAITS, null]) {
      try {
        const r = await fetch(this.url + p, {
          method, body: body === undefined ? undefined : JSON.stringify(body),
          headers: { "Content-Type": "application/json", ...(this.token ? { Authorization: `Bearer ${this.token}` } : {}) },
        });
        if (!r.ok) throw Object.assign(new Error(`${method} ${p}: HTTP ${r.status} ${(await r.text()).slice(0, 200)}`), { http: true });
        return r.status === 204 ? null : r.json();
      } catch (e) {
        // only a GET or a refused connection is retried: a write that may have arrived is never sent twice
        const refused = e.cause?.code === "ECONNREFUSED";
        if (e.http || wait === null || (method !== "GET" && !refused)) throw e;
        process.stderr.write(`API not answering (${e.message.slice(0, 80)}); retry in ${wait} s\n`);
        await new Promise((res) => setTimeout(res, wait * 1000));
      }
    }
  }
  toGen(t) { return t && { ...t, status: this.back[t.status] || t.status }; }
  toRemote(patch) { return patch.status ? { ...patch, status: this.map[patch.status] || patch.status } : patch; }
  async list() { return (await this.req(this.items)).map((t) => this.toGen(t)); }
  async get(id) { return (await this.list()).find((t) => t.id === Number(id)) || null; }
  async create(body) { return this.toGen(await this.req(this.items, this.toRemote({ status: "idea", ...body }), "POST")); }
  async update(id, patch) { return this.toGen(await this.req(`${this.items}/${id}`, this.toRemote(patch), "PATCH")); }
  async queue() {
    const q = this.map.queue || "queue";
    return (await this.req(`${this.items}?status=${encodeURIComponent(q)}`)).map((t) => this.toGen(t)).filter((t) => t.status === "queue");
  }
  async reorder(ids) {
    if (!this.queueOrder) return;
    const o = this.queueOrder;
    await this.req(o.path, ids.map((id) => ({ ...(o.item || {}), id: Number(id) })), o.method || "PUT");
  }
}
