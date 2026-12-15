#!/usr/bin/env node
// backlog: the project's to-do list for people and for the autopilot (SQLite in .claude/autopilot/, or the REST API set in
// .claude/autopilot.json). Statuses: idea queue doing review decide done dropped.
import fs from "node:fs";
import path from "node:path";
import { load, today } from "../lib/config.mjs";
import { open, CLOSED } from "../lib/store.mjs";
import { apply, enqueue } from "../lib/plan.mjs";
import { parse, first, line } from "../lib/cli.mjs";
import { Efforts, check as checkEffort } from "../lib/effort.mjs";

const HELP = `backlog <command>
  add "title" [--text t] [--area a] [--kind k] [--effort e] [--queue]   new item (idea, or queued at the end)
  list [--status s] [--area a] [--all]                     open items (--all: closed too)
  show <id>                                                the whole item
  set <id> [--status s] [--text t] [--area a] [--title t] [--effort e] [--note text --by who]   change it; --note appends "[who date] text"
                                                           effort of its autopilot turns: low medium high xhigh max
  search <words...>                                        open items with every word
  areas                                                    open items per area
  dump [--area a,b] [--short 300] [--out file]             open items, one line each, by area (read it whole for a triage)
  queue [ids...]                                           show the queue, or put these ids in front, in this order
  apply <plan.json> [--dry]                                apply a triage plan (format in lib/plan.mjs)`;

async function main() {
  const [cmd, ...rest] = process.argv.slice(2);
  const { pos, flags } = parse(rest, ["queue", "all", "dry"]);
  if (!cmd || cmd === "help" || flags.help) return console.log(HELP);
  const cfg = load();
  const store = open(cfg);
  const efforts = new Efforts(cfg.db);
  const eff = (t) => { const e = efforts.get(t.id); return e ? ` {${e}}` : ""; };
  if (typeof flags.effort === "string") checkEffort(flags.effort);
  const openOnly = async () => (await store.list()).filter((t) => flags.all || !CLOSED.has(t.status));
  switch (cmd) {
    case "add": {
      const t = await store.create({ title: pos.join(" "), text: flags.text, area: flags.area, kind: flags.kind });
      if (typeof flags.effort === "string") efforts.set(t.id, flags.effort, "add");
      if (flags.queue) await enqueue(store, [...(await store.queue()).map((q) => q.id), t.id], { log: () => {} });
      return console.log(`#${t.id} ${flags.queue ? "queued" : t.status}${eff(t)}: ${first(t)}`);
    }
    case "list":
      for (const t of await openOnly())
        if ((!flags.status || t.status === flags.status) && (!flags.area || t.area === flags.area)) console.log(`#${t.id} [${t.status}${t.area ? "|" + t.area : ""}]${eff(t)} ${first(t)}`);
      return;
    case "show": {
      const t = await store.get(pos[0]);
      return console.log(t ? JSON.stringify({ ...t, effort: efforts.get(t.id) }, null, 1) : `#${pos[0]} not found`);
    }
    case "set": {
      const t = await store.get(pos[0]);
      if (!t) throw new Error(`#${pos[0]} not found`);
      const patch = Object.fromEntries(["status", "text", "area", "title", "kind"].filter((k) => typeof flags[k] === "string").map((k) => [k, flags[k]]));
      if (flags.note) patch.text = (patch.text ?? t.text ?? "") + `\n\n[${flags.by || "note"} ${today()}] ${flags.note}`;
      if (typeof flags.effort === "string") efforts.set(t.id, flags.effort, flags.note || "set");
      const u = await store.update(t.id, patch);
      return console.log(`#${u.id} [${u.status}]${eff(u)} ${first(u)}`);
    }
    case "search": {
      const words = pos.map((w) => w.toLowerCase());
      for (const t of await openOnly()) if (words.every((w) => line(t).toLowerCase().includes(w))) console.log(line(t).slice(0, 220));
      return;
    }
    case "areas": {
      const n = {};
      for (const t of await openOnly()) n[t.area || "(no area)"] = (n[t.area || "(no area)"] || 0) + 1;
      return Object.entries(n).sort((a, b) => b[1] - a[1]).forEach(([a, c]) => console.log(`${String(c).padStart(4)} ${a}`));
    }
    case "dump": {
      const keys = typeof flags.area === "string" ? new Set(flags.area.split(",").map((s) => s.trim())) : null;
      const short = flags.short ? Number(flags.short) : undefined;
      const rows = (await openOnly()).filter((t) => !keys || keys.has(t.area))
        .sort((a, b) => String(a.area || "").localeCompare(String(b.area || "")) || a.id - b.id)
        .map((t) => `[${t.area || "-"}] ${line(t)}`.slice(0, short));
      if (typeof flags.out !== "string") return console.log(rows.join("\n"));
      fs.mkdirSync(path.dirname(path.resolve(flags.out)), { recursive: true });
      fs.writeFileSync(flags.out, rows.join("\n") + "\n");
      return console.log(`${rows.length} open items -> ${flags.out}`);
    }
    case "queue":
      if (pos.length) return enqueue(store, pos);
      for (const t of await store.queue()) console.log(`#${t.id} [${t.area || "-"}] {${efforts.of(cfg, t.id)}} ${first(t)}`);
      return;
    case "apply":
      return apply(store, JSON.parse(fs.readFileSync(pos[0], "utf8")), { dry: !!flags.dry, efforts });
    default:
      console.log(HELP);
      process.exitCode = 1;
  }
}

main().catch((e) => { console.error(`backlog: ${e.message}`); process.exitCode = 1; });
