import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync, spawn } from "node:child_process";
import { SqliteStore, HttpStore } from "../plugins/autopilot/lib/store.mjs";
import { apply, enqueue } from "../plugins/autopilot/lib/plan.mjs";
import { Runs } from "../plugins/autopilot/lib/runs.mjs";
import * as limit from "../plugins/autopilot/lib/limit.mjs";
import { finalLine, buildPrompt, args } from "../plugins/autopilot/lib/turn.mjs";
import { Efforts, raise } from "../plugins/autopilot/lib/effort.mjs";
import * as tree from "../plugins/autopilot/lib/tree.mjs";
import { DEFAULTS } from "../plugins/autopilot/lib/config.mjs";

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), "ap-test-"));
const quiet = { log: () => {} };

test("sqlite store: create, update, queue order", async () => {
  const s = new SqliteStore(path.join(tmp(), "a.db"));
  const a = await s.create({ title: "a" }), b = await s.create({ title: "b" });
  assert.equal(a.status, "idea");
  await enqueue(s, [b.id, a.id], quiet);
  assert.deepEqual((await s.queue()).map((t) => t.id), [b.id, a.id]);
  await assert.rejects(s.update(a.id, { status: "nope" }));
});

test("plan: validates, applies, is resumable and accepts Spanish keys", async () => {
  const s = new SqliteStore(path.join(tmp(), "p.db"));
  const [x, y, z, w] = [await s.create({ title: "x", text: "old x" }), await s.create({ title: "y" }), await s.create({ title: "z" }), await s.create({ title: "w" })];
  const plan = { fecha: "15/12/2026", nuevos: [{ clave: "n", title: "fresh" }], descartar: { [x.id]: "stale" }, hecho: { [y.id]: "grep ok" },
    unificar: { [z.id]: String(w.id) }, cola: [w.id, "#n"] };
  await apply(s, plan, quiet);
  assert.equal((await s.get(x.id)).status, "dropped");
  assert.equal((await s.get(y.id)).status, "done");
  assert.match((await s.get(w.id)).text, new RegExp(`Merges #${z.id}`));
  const q = (await s.queue()).map((t) => t.title);
  assert.deepEqual(q, ["w", "fresh"]);
  await apply(s, plan, quiet); // again: nothing breaks, nothing duplicated
  assert.equal((await s.list()).filter((t) => t.title === "fresh").length, 1);
  await assert.rejects(apply(s, { drop: { 999: "x" } }, quiet), /missing or already closed 999/);
});

test("runs: pause is a desired state the runner reads; turns keep session ids", () => {
  const r = new Runs(path.join(tmp(), "r.db"));
  const id = r.start(1, "h", {});
  assert.equal(r.desired(id), "run");
  r.request(id, "pause");
  assert.equal(r.desired(id), "pause");
  r.turn({ run_id: id, n: 1, item_id: 3, kind: "item", session_id: "abc", peak_ctx: 1000 });
  assert.ok(r.sessionIds().has("abc"));
  r.end(id, "paused");
  assert.equal(r.active().length, 0);
});

test("limit: reset time from the message, otherwise the fallback wait", () => {
  const now = new Date(2026, 11, 15, 3, 0);
  assert.ok(limit.isLimit("You've hit your 5-hour limit · resets 6:40am"));
  const t = limit.backAt("resets 6:40am (America/Argentina/Buenos_Aires)", now, 30);
  assert.deepEqual([t.getDate(), t.getHours(), t.getMinutes()], [15, 6, 42]);
  assert.equal(limit.backAt("resets 1am", now, 30).getDate(), 16);
  assert.equal(limit.backAt("resets Dec 20, 9am", now, 30).getDate(), 20);
  assert.equal(limit.backAt("nothing", now, 30) - now, 30 * 60000);
  const acc = new limit.Accounts(["a", "b"]);
  acc.exhaust("a", new Date(now.getTime() + 1000));
  assert.equal(acc.free(now), "b");
});

test("final line in English or Spanish", () => {
  assert.equal(finalLine("blah\nDONE #3 ok"), "DONE #3 ok");
  assert.equal(finalLine("SIGUE #4 falta S2\n"), "NEXT #4 falta S2");
  assert.equal(finalLine("no line here"), null);
});

test("prompt: item, backlog command, project rules and handoff blocks", () => {
  const root = tmp();
  fs.mkdirSync(path.join(root, ".claude"));
  fs.writeFileSync(path.join(root, ".claude", "autopilot-rules.md"), "Never touch prod.");
  const cfg = { ...DEFAULTS, root, prompts: {} };
  const p = buildPrompt(cfg, { id: 7, title: "t", text: "do it" }, { next: "NEXT #7 S2 left", foreign: ["a.py"] });
  assert.match(p, /#7/);
  assert.match(p, /backlog\.mjs" set 7 --status doing/);
  assert.match(p, /Never touch prod\./);
  assert.match(p, /S2 left/);
  assert.match(p, /a\.py/);
  assert.doesNotMatch(p, /\{(id|item|rules|backlog)\}/);
});

test("tree: dirty paths minus ignored, other sessions minus own ones", () => {
  const root = tmp();
  execFileSync("git", ["init", "-q"], { cwd: root });
  fs.mkdirSync(path.join(root, ".claude"));
  fs.writeFileSync(path.join(root, ".claude", "h.md"), "x");
  fs.writeFileSync(path.join(root, "a.txt"), "x");
  assert.deepEqual(tree.dirty(root, [".claude/"]), ["a.txt"]);
  const proj = tmp();
  fs.writeFileSync(path.join(proj, "own.jsonl"), "{}");
  const old = Date.now() + 20 * 60000; // files written now look 20 min old
  assert.equal(tree.otherSessionActive(root, ["a.txt"], { exclude: new Set(["own"]), now: old, dirs: [proj] }), false);
  fs.writeFileSync(path.join(proj, "other.jsonl"), "{}");
  assert.equal(tree.otherSessionActive(root, [], { exclude: new Set(["own"]), now: old, dirs: [proj] }), true);
});

test("http store maps statuses both ways", async () => {
  const calls = [];
  const s = new HttpStore({ root: tmp(), backlog: { url: "http://x", statusMap: { queue: "cola", review: "validar" } } });
  s.req = async (p, body, method = "GET") => { calls.push([method, p, body]); return method === "GET" ? [{ id: 1, status: "cola" }, { id: 2, status: "idea" }] : { id: 1, status: "validar" }; };
  assert.deepEqual((await s.queue()).map((t) => t.status), ["queue"]);
  assert.equal((await s.update(1, { status: "review" })).status, "review");
  assert.deepEqual(calls.at(-1), ["PATCH", "/todos/1", { status: "validar" }]);
});

test("effort: per item in the autopilot's own db, default, raise capped, in the command and in a plan", async () => {
  const db = path.join(tmp(), "e.db");
  const e = new Efforts(db), cfg = { ...DEFAULTS };
  assert.equal(e.of(cfg, 5), "low");
  e.set(5, "medium", "big");
  assert.equal(e.of(cfg, 5), "medium");
  assert.throws(() => e.set(5, "huge"), /unknown effort/);
  assert.equal(raise("low", "medium"), "medium");
  assert.equal(raise("medium", "medium"), null);
  const a = args(cfg, "claude", { effort: "medium" })[1];
  assert.equal(a[a.indexOf("--effort") + 1], "medium");
  assert.equal(args(cfg, "claude")[1][args(cfg, "claude")[1].indexOf("--effort") + 1], "low");
  const s = new SqliteStore(db);
  const x = await s.create({ title: "x" });
  await apply(s, { date: "15/12/2026", new: [{ key: "n", title: "big one" }], esfuerzo: { [x.id]: "low", "#n": "medium" } }, { ...quiet, efforts: e });
  const n = (await s.list()).find((t) => t.title === "big one");
  assert.equal(e.get(n.id), "medium");
  await assert.rejects(apply(s, { effort: { [x.id]: "huge" } }, { ...quiet, efforts: e }), /unknown effort/);
  await assert.rejects(apply(s, { effort: { [x.id]: "low" } }, quiet), /no effort store/);
});

test("runs: turns keep their effort (and a 0.1.0 database gets the column)", () => {
  const f = path.join(tmp(), "old.db");
  const r0 = new Runs(f);
  const r = new Runs(f); // second open: the ALTER is a no-op
  const id = r.start(1, "h", {});
  r.turn({ run_id: id, n: 1, item_id: 3, kind: "item", effort: "medium" });
  assert.equal(r.turns(id)[0].effort, "medium");
  r0.db.close();
});

test("tree: a passing git status failure is retried, a lasting one gives null", () => {
  let calls = 0;
  const flaky = () => { if (++calls < 3) throw new Error("index.lock"); return " M a.txt\n"; };
  assert.deepEqual(tree.dirty(".", [], { waitMs: 1, status: flaky }), ["a.txt"]);
  assert.equal(calls, 3);
  calls = 0;
  assert.equal(tree.dirty(".", [], { tries: 2, waitMs: 1, status: () => { calls++; throw new Error("not a repo"); } }), null);
  assert.equal(calls, 2);
});

test("database: a write waits for another process holding the lock", async () => {
  const file = path.join(tmp(), "busy.db");
  const runs = new Runs(file), s = new SqliteStore(file), id = runs.start(1, "h", {});
  const holder = spawn(process.execPath, ["-e", `const { DatabaseSync } = require("node:sqlite"); const db = new DatabaseSync(process.argv[1]);
    db.exec("BEGIN EXCLUSIVE"); console.log("held"); setTimeout(() => db.exec("COMMIT"), 700);`, file], { stdio: ["ignore", "pipe", "inherit"] });
  const closed = new Promise((r) => holder.on("close", r));
  await new Promise((r) => holder.stdout.once("data", r));
  runs.beat(id, "waiting-tree", null);
  assert.equal(runs.get(id).real, "waiting-tree");
  assert.equal((await s.create({ title: "x" })).title, "x");
  await closed;
});
