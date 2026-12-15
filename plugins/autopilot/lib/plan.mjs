// Apply a triage plan to the backlog in one command: validate first (ids that do not exist or are already closed stop
// everything before writing), print the readable plan, then write. Resumable: re-running the same plan skips what it already
// wrote (the triage mark of that date in the text, or the same rewritten text) and reuses new items with the same title.
//
// Plan: { "date": "15/12/2026",
//   "new":    [{ "key": "r1", "title": "...", "text": "...", "area": "..." }],   created first; "#r1" in texts = its id
//   "drop":   { "12": "why" },         "done": { "13": "how it was verified" },
//   "merge":  { "14": "15" | "#r1" },  the target gets a summary of the source
//   "append": { "16": "text added" },  "rewrite": { "17": "whole new text" },
//   "decide": { "18": "questions for the user" },                               status decide
//   "queue":  [19, "#r1"],                                                       to the queue in this order, ahead of the current one
//   "effort": { "19": "low", "#r1": "medium" } }                                 reasoning effort of the autopilot turns (needs `efforts`)
// Spanish keys (fecha, nuevos, clave, descartar, hecho, unificar, sumar, reescribir, cola, esfuerzo) are accepted too.
import { CLOSED } from "./store.mjs";
import { check as checkEffort } from "./effort.mjs";

const ALIAS = { fecha: "date", nuevos: "new", descartar: "drop", hecho: "done", unificar: "merge", sumar: "append", reescribir: "rewrite", cola: "queue", definir: "decide", esfuerzo: "effort" };

export function normalize(raw) {
  const p = {};
  for (const [k, v] of Object.entries(raw)) p[ALIAS[k] || k] = v;
  if (p.definiciones) throw new Error("'definiciones' is not supported: use 'decide' with the questions in the text");
  p.new = (p.new || []).map((n) => ({ ...n, key: n.key ?? n.clave }));
  return p;
}

export async function apply(store, raw, { dry = false, log = console.log, efforts = null } = {}) {
  const plan = normalize(raw);
  Object.values(plan.effort || {}).forEach(checkEffort);
  if (plan.effort && !efforts) throw new Error("this plan sets effort but no effort store was given");
  const date = plan.date || "";
  const all = new Map((await store.list()).map((t) => [t.id, t]));
  const marks = [`triage ${date})`, `triage ${date}:`];
  const applied = (i) => {
    const txt = all.get(i)?.text || "";
    return marks.some((m) => txt.includes(m)) || txt === plan.rewrite?.[String(i)];
  };
  const touched = new Set();
  for (const k of ["drop", "done", "merge", "append", "rewrite", "decide"]) Object.keys(plan[k] || {}).forEach((i) => touched.add(Number(i)));
  Object.values(plan.merge || {}).filter((d) => !String(d).startsWith("#")).forEach((d) => touched.add(Number(d)));
  (plan.queue || []).filter((i) => !String(i).startsWith("#")).forEach((i) => touched.add(Number(i)));
  Object.keys(plan.effort || {}).filter((i) => !i.startsWith("#")).forEach((i) => touched.add(Number(i)));
  const bad = [...touched].filter((i) => !all.has(i) || (CLOSED.has(all.get(i).status) && !applied(i))).sort((a, b) => a - b);
  if (bad.length) throw new Error(`invalid plan, nothing written: missing or already closed ${bad.join(", ")}`);

  const ids = {};
  for (const n of plan.new) {
    const { key, clave, ...body } = n;
    const same = [...all.values()].find((t) => t.title === n.title && !CLOSED.has(t.status));
    ids["#" + key] = same ? `#${same.id}` : dry ? "#?" : `#${(await store.create(body)).id}`;
    log(`new ${ids["#" + key]} ${n.title}`);
  }
  const ref = (v) => ids[String(v)] || `#${v}`;
  const changes = new Map();
  const ch = (i) => (changes.has(i) ? changes.get(i) : changes.set(i, {}).get(i));
  const text = (i) => changes.get(i)?.text ?? all.get(i).text ?? "";
  const view = [];
  for (const [i, t] of Object.entries(plan.rewrite || {})) ch(Number(i)).text = t;
  for (const [i, why] of Object.entries(plan.drop || {})) {
    Object.assign(ch(+i), { status: "dropped", text: text(+i) + `\n\nDropped (triage ${date}): ${why}.` });
    view.push(`#${i} drop: ${why}`);
  }
  for (const [i, how] of Object.entries(plan.done || {})) {
    Object.assign(ch(+i), { status: "done", text: text(+i) + `\n\nDone (triage ${date}): ${how}.` });
    view.push(`#${i} done: ${how}`);
  }
  for (const [o, d] of Object.entries(plan.merge || {})) {
    Object.assign(ch(+o), { status: "dropped", text: text(+o) + `\n\nMerged into ${ref(d)} (triage ${date}).` });
    view.push(`#${o} merge into ${ref(d)}`);
    if (String(d).startsWith("#")) continue;
    const summary = (all.get(+o).text || all.get(+o).title || "").replace(/\n/g, " ").slice(0, 180);
    ch(+d).text = text(+d) + `\n\nMerges #${o} (triage ${date}): ${summary}`;
  }
  for (const [i, q] of Object.entries(plan.decide || {})) {
    Object.assign(ch(+i), { status: "decide", text: text(+i) + `\n\nTo decide (triage ${date}): ${q}` });
    view.push(`#${i} decide: ${q.slice(0, 120)}`);
  }
  for (const [i, extra] of Object.entries(plan.append || {})) ch(+i).text = text(+i) + "\n\n" + extra;
  view.push(...Object.entries(plan.rewrite || {}).map(([i, t]) => `#${i} rewrite: ${t.slice(0, 120)}`));
  view.push(...Object.entries(plan.append || {}).map(([i, t]) => `#${i} append: ${t.slice(0, 120)}`));
  if (dry) log(view.sort((a, b) => a.split(" ")[1].localeCompare(b.split(" ")[1])).join("\n"));

  const skipped = [...changes.keys()].filter(applied);
  skipped.forEach((i) => changes.delete(i));
  if (skipped.length) log(`${skipped.length} already applied by an earlier run: skipped`);
  const count = {};
  for (const [i, body] of changes) {
    if (body.text) for (const [k, v] of Object.entries(ids)) body.text = body.text.replaceAll(k, v);
    count[body.status || "text"] = (count[body.status || "text"] || 0) + 1;
    if (!dry) await store.update(i, body);
  }
  log(`${changes.size} changes${dry ? " (dry run, nothing written)" : ""} ${JSON.stringify(count)}`);
  if (plan.queue?.length) await enqueue(store, plan.queue.map((i) => ref(i)), { dry, log });
  const eff = Object.entries(plan.effort || {}).map(([i, e]) => [ref(i), e]);
  if (eff.length) log(`effort: ${eff.map(([i, e]) => `${i} ${e}`).join(" ")}`);
  if (!dry) for (const [i, e] of eff) efforts.set(Number(i.replace("#", "")), e, `triage ${date}`);
}

// Items go to the queue in this order, ahead of what was queued (idempotent).
export async function enqueue(store, refs, { dry = false, log = console.log } = {}) {
  const order = refs.map((r) => Number(String(r).replace("#", ""))).filter((n) => !Number.isNaN(n));
  log(`queue: ${refs.join(" ")}`);
  if (dry) return;
  const current = (await store.queue()).map((t) => t.id);
  for (const i of order) if (!current.includes(i)) await store.update(i, { status: "queue" });
  await store.reorder([...order, ...current.filter((i) => !order.includes(i))]);
}
