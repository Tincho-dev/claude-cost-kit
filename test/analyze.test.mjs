import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { analyze } from "../plugins/cost-insights/lib/analyze.mjs";
import { diagnose } from "../plugins/cost-insights/lib/diagnose.mjs";
import { loadPrices } from "../plugins/cost-insights/lib/pricing.mjs";

function fixture() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "cc-"));
  const proj = path.join(root, "projects", "D--work-app");
  fs.mkdirSync(path.join(proj, "s1", "subagents"), { recursive: true });
  const t0 = Date.parse("2026-12-01T10:00:00Z");
  const lines = [];
  const at = (min) => new Date(t0 + min * 60000).toISOString();
  lines.push({ type: "user", cwd: "D:\\work\\app", timestamp: at(0), message: { role: "user", content: "Fix the login bug" } });
  for (let i = 0; i < 10; i++) {
    const id = `toolu_${i}`;
    lines.push({ type: "assistant", requestId: `r${i}`, timestamp: at(i), message: { id: `m${i}`, model: "claude-opus-5-5",
      content: [{ type: "tool_use", id, name: "Bash", input: { command: "sleep 60; curl localhost" } }],
      usage: { input_tokens: 10, cache_creation_input_tokens: 1000, cache_read_input_tokens: 300000, output_tokens: 100 } } });
    // duplicate streaming line for the same message must not be billed twice
    lines.push({ type: "assistant", requestId: `r${i}`, timestamp: at(i), message: { id: `m${i}`, model: "claude-opus-5-5", content: [],
      usage: { input_tokens: 10, cache_creation_input_tokens: 1000, cache_read_input_tokens: 300000, output_tokens: 100 } } });
    lines.push({ type: "user", timestamp: at(i), message: { role: "user", content: [{ type: "tool_result", tool_use_id: id, content: "ok" }] } });
  }
  fs.writeFileSync(path.join(proj, "s1.jsonl"), lines.map((l) => JSON.stringify(l)).join("\n"));
  fs.writeFileSync(path.join(proj, "s1", "subagents", "a.jsonl"), JSON.stringify({ type: "assistant", requestId: "x", timestamp: at(3),
    message: { id: "sub1", model: "claude-haiku-5-5", content: [], usage: { input_tokens: 1000000, output_tokens: 0 } } }));
  return root;
}

test("analyze bills each message once and attaches subagents", async () => {
  const dir = fixture();
  const [s] = await analyze({ dirs: [dir], priceFor: loadPrices() });
  // per call: 10*4 + 1000*1.25*4 + 300000*0.2 + 100*20 = 40 + 5000 + 60000 + 2000 = 67040 / 1e6
  const main = 10 * 0.06704;
  assert.equal(s.calls, 11);
  assert.ok(Math.abs(s.cost - (main + 0.1)) < 1e-9, `cost ${s.cost}`);
  assert.ok(Math.abs(s.subagentCost - 0.1) < 1e-9);
  assert.equal(s.prompts, 1);
  assert.equal(s.project, "work/app");
  assert.equal(s.peakCtx, 301010);
  assert.equal(s.pollCalls, 9);
});

test("diagnose flags polling and long context", async () => {
  const [s] = await analyze({ dirs: [fixture()], priceFor: loadPrices() });
  const rules = diagnose(s).map((f) => f.rule);
  assert.ok(rules.includes("polling"));
  assert.ok(rules.includes("longContext"));
});
