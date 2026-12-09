// Self-contained HTML report: no external scripts, fonts or network calls.
import { k } from "./diagnose.mjs";

const PARTS = [
  ["cacheRead", "Cache reads (re-reading context)", "--s1"],
  ["cacheWrite", "Cache writes", "--s2"],
  ["output", "Output", "--s3"],
  ["input", "Uncached input", "--s4"],
];

const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const usd = (n) => "$" + n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const pct = (a, b) => (b ? Math.round((100 * a) / b) : 0) + "%";
const date = (ts) => (ts ? new Date(ts).toISOString().slice(0, 10) : "");

function bars(rows, label, value, tip) {
  const max = Math.max(...rows.map(value), 0.0001);
  return `<div class="bars">${rows
    .map((r) => {
      const w = Math.max(0.5, (100 * value(r)) / max);
      return `<div class="bar-row" data-tip="${esc(tip(r))}"><div class="bar-label">${esc(label(r))}</div><div class="bar-track"><div class="bar" style="width:${w}%"></div></div><div class="bar-val">${usd(value(r))}</div></div>`;
    })
    .join("")}</div>`;
}

function stack(parts, total) {
  return `<div class="stack">${PARTS.map(([key, name, v]) => {
    const w = total ? (100 * parts[key]) / total : 0;
    return w < 0.2 ? "" : `<div class="seg" style="width:${w}%;background:var(${v})" data-tip="${esc(name)}: ${usd(parts[key])} (${pct(parts[key], total)})"></div>`;
  }).join("")}</div>
  <div class="legend">${PARTS.map(([key, name, v]) => `<span><i style="background:var(${v})"></i>${esc(name)} <b>${usd(parts[key])}</b> · ${pct(parts[key], total)}</span>`).join("")}</div>`;
}

export function renderHtml({ sessions, projects, findings, totals, meta }) {
  const top = sessions.slice(0, 25);
  const tiles = [
    ["Estimated spend", usd(totals.cost), `${meta.sessions} chats · API list prices`],
    ["Re-reading context", pct(totals.parts.cacheRead, totals.cost), usd(totals.parts.cacheRead)],
    ["Top project", projects[0] ? pct(projects[0].cost, totals.cost) : "-", esc(projects[0]?.project || "")],
    ["Subagents", pct(totals.subagentCost, totals.cost), usd(totals.subagentCost)],
  ];
  const sessionRows = sessions.slice(0, 200).map((s) => `
    <tr><td class="num">${usd(s.cost)}</td><td>${esc(s.project)}<div class="muted">${esc(s.account)} · ${date(s.first)}</div></td>
    <td class="title">${esc(s.title || s.sessionId)}<div class="muted mono">${esc(s.sessionId.slice(0, 8))}</div></td>
    <td class="num">${s.calls}</td><td class="num">${s.prompts}</td><td class="num">${k(s.peakCtx)}</td><td class="num">${s.compactions}</td>
    <td class="num">${pct(s.parts.cacheRead, s.cost)}</td>
    <td>${s.findings.map((f) => `<span class="chip" title="${esc(f.evidence)}">${esc(f.title)}</span>`).join(" ")}</td></tr>`).join("");

  const detail = top.filter((s) => s.findings.length).slice(0, 12).map((s) => `
    <details><summary><b>${usd(s.cost)}</b> · ${esc(s.project)} · ${esc((s.title || "").slice(0, 90))} <span class="muted mono">${esc(s.sessionId.slice(0, 8))}</span></summary>
    <p class="muted">${s.calls} calls · ${s.prompts} messages · peak context ${k(s.peakCtx)} · ${s.compactions} compactions · top tools: ${Object.entries(s.tools).sort((a, b) => b[1] - a[1]).slice(0, 4).map(([n, c]) => `${esc(n)} ${c}`).join(", ")}</p>
    ${stack(s.parts, s.cost)}
    <ul>${s.findings.map((f) => `<li><b>${esc(f.title)}</b>${f.saving ? ` · could save ~${usd(f.saving)}` : ""}<br><span class="muted">${esc(f.evidence)}</span><br>${esc(f.fix)}</li>`).join("")}</ul></details>`).join("");

  return `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Claude Code cost report</title><style>
.viz-root{color-scheme:light;--surface-1:#fff;--surface-2:#f6f6f4;--border:#e4e4e0;--text-primary:#191919;--text-secondary:#666;--s1:#257de0;--s2:#f47230;--s3:#00b894;--s4:#f2a600}
@media (prefers-color-scheme:dark){:root:where(:not([data-theme="light"])) .viz-root{color-scheme:dark;--surface-1:#191919;--surface-2:#222;--border:#333;--text-primary:#efefef;--text-secondary:#9c9c9c;--s1:#338ced;--s2:#e76624;--s3:#00a888;--s4:#d28e05}}
:root[data-theme="dark"] .viz-root{color-scheme:dark;--surface-1:#191919;--surface-2:#222;--border:#333;--text-primary:#efefef;--text-secondary:#9c9c9c;--s1:#338ced;--s2:#e76624;--s3:#00a888;--s4:#d28e05}
*{box-sizing:border-box}body{margin:0;background:#fff}@media (prefers-color-scheme:dark){body{background:#191919}}
.viz-root{background:var(--surface-1);color:var(--text-primary);font:14px/1.5 system-ui,-apple-system,Segoe UI,sans-serif;padding:32px;max-width:1200px;margin:auto;min-height:100vh}
h1{font-size:24px;margin:0 0 4px}h2{font-size:17px;margin:36px 0 12px}.muted{color:var(--text-secondary);font-size:12px}.mono{font-family:ui-monospace,Consolas,monospace}
.tiles{display:grid;grid-template-columns:repeat(auto-fit,minmax(200px,1fr));gap:12px;margin-top:20px}
.tile{background:var(--surface-2);border:1px solid var(--border);border-radius:10px;padding:14px 16px}.tile .v{font-size:26px;font-weight:650}.tile .l{color:var(--text-secondary);font-size:12px;text-transform:uppercase;letter-spacing:.04em}
.bars{display:flex;flex-direction:column;gap:6px}.bar-row{display:grid;grid-template-columns:minmax(160px,300px) 1fr 90px;gap:10px;align-items:center;padding:2px 0}
.bar-row:hover{background:var(--surface-2)}.bar-label{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.bar-track{height:14px}
.bar{height:100%;background:var(--s1);border-radius:0 4px 4px 0}.bar-val{text-align:right;font-variant-numeric:tabular-nums}
.stack{display:flex;gap:2px;height:18px;margin:8px 0}.seg{height:100%}.seg:first-child{border-radius:4px 0 0 4px}.seg:last-child{border-radius:0 4px 4px 0}
.legend{display:flex;flex-wrap:wrap;gap:6px 18px;font-size:12px;color:var(--text-secondary)}.legend b{color:var(--text-primary);font-weight:600}.legend i{display:inline-block;width:10px;height:10px;border-radius:2px;margin-right:6px;vertical-align:-1px}
.finding{border-left:3px solid var(--s2);background:var(--surface-2);padding:10px 14px;margin:8px 0;border-radius:0 8px 8px 0}
table{border-collapse:collapse;width:100%;font-size:13px}th,td{text-align:left;padding:6px 8px;border-bottom:1px solid var(--border);vertical-align:top}th{color:var(--text-secondary);font-weight:500;font-size:12px}
.num{text-align:right;font-variant-numeric:tabular-nums;white-space:nowrap}td.title{max-width:340px}.chip{display:inline-block;border:1px solid var(--border);border-radius:99px;padding:0 8px;font-size:11px;margin:1px 0;white-space:nowrap}
details{border:1px solid var(--border);border-radius:8px;padding:10px 14px;margin:8px 0}summary{cursor:pointer}
#tip{position:fixed;pointer-events:none;background:var(--text-primary);color:var(--surface-1);font-size:12px;padding:4px 8px;border-radius:6px;display:none;z-index:9;max-width:420px}
</style></head><body><div class="viz-root">
<h1>Claude Code cost report</h1>
<div class="muted">Generated ${esc(new Date().toISOString().slice(0, 16).replace("T", " "))} · ${esc(meta.dirs.join(", "))}${meta.sinceDays ? ` · last ${meta.sinceDays} days` : ""}. Estimates at API list prices; on a Pro/Max/Team seat your bill is different. Compare chats, not invoices.</div>
<div class="tiles">${tiles.map(([l, v, s]) => `<div class="tile"><div class="l">${esc(l)}</div><div class="v">${v}</div><div class="muted">${s}</div></div>`).join("")}</div>
<h2>Where the money went</h2>${stack(totals.parts, totals.cost)}
<h2>What to change first</h2>
${findings.map((f) => `<div class="finding"><b>${esc(f.title)}</b> · ${f.sessions} chats${f.saving ? ` · could save ~${usd(f.saving)}` : ""}<br>${esc(f.fix)}</div>`).join("") || '<p class="muted">No findings.</p>'}
<p class="muted">Savings are rough and overlap between rules: do not add them up.</p>
<h2>Cost by project</h2>${bars(projects.slice(0, 15), (p) => `${p.project} (${p.account})`, (p) => p.cost, (p) => `${p.project} · ${p.sessions} chats · ${usd(p.cost)} · ${pct(p.parts.cacheRead, p.cost)} cache reads`)}
<h2>Most expensive chats</h2>${bars(top.slice(0, 15), (s) => s.title || s.sessionId, (s) => s.cost, (s) => `${s.project} · ${s.calls} calls · peak ${k(s.peakCtx)}`)}
<h2>Why the top chats cost what they did</h2>${detail || '<p class="muted">No findings.</p>'}
<h2>All chats</h2><table><thead><tr><th class="num">Cost</th><th>Project</th><th>Chat</th><th class="num">Calls</th><th class="num">Msgs</th><th class="num">Peak ctx</th><th class="num">Compact</th><th class="num">Cache reads</th><th>Findings</th></tr></thead><tbody>${sessionRows}</tbody></table>
${sessions.length > 200 ? `<p class="muted">Showing 200 of ${sessions.length} chats. Use --json for all.</p>` : ""}
<div id="tip"></div></div>
<script>const t=document.getElementById("tip");document.addEventListener("mousemove",e=>{const el=e.target.closest("[data-tip]");if(!el){t.style.display="none";return}t.textContent=el.dataset.tip;t.style.display="block";t.style.left=Math.min(e.clientX+12,innerWidth-440)+"px";t.style.top=(e.clientY+14)+"px"});</script>
</body></html>`;
}
