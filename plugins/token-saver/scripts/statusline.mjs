#!/usr/bin/env node
// Status line: model · context size · session cost, with a nudge to /handoff when the
// context gets large. Configure in settings.json (see README):
//   "statusLine": { "type": "command", "command": "node <path>/statusline.mjs" }
// TOKEN_SAVER_CTX_WARN sets the warning threshold in tokens (default 200000).
let data = "";
for await (const chunk of process.stdin) data += chunk;
let s = {};
try { s = JSON.parse(data || "{}"); } catch {}

const warn = Number(process.env.TOKEN_SAVER_CTX_WARN || 200000);
const cw = s.context_window || {};
const ctx = cw.total_input_tokens ?? 0;
const pct = cw.used_percentage;
const cost = s.cost?.total_cost_usd;
const fmt = (n) => (n >= 1e6 ? (n / 1e6).toFixed(1) + "M" : Math.round(n / 1000) + "k");

const parts = [s.model?.display_name || "Claude"];
if (ctx) parts.push(`ctx ${fmt(ctx)}${pct != null ? ` (${Math.round(pct)}%)` : ""}`);
if (cost != null) parts.push(`$${cost.toFixed(2)}`);
let line = parts.join(" · ");
if (ctx > warn) line += " · large context: /handoff + /clear";
process.stdout.write(line);
