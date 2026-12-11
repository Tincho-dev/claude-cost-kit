import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { check as guard } from "../plugins/token-saver/hooks/guard-wait.mjs";
import { check as trim } from "../plugins/token-saver/hooks/trim-output.mjs";

const bash = (command, extra = {}) => ({ tool_name: "Bash", tool_input: { command, ...extra } });

test("guard-wait blocks long sleeps and polling loops", () => {
  assert.equal(guard(bash("sleep 110; curl -s localhost:3000")).hookSpecificOutput.permissionDecision, "deny");
  assert.equal(guard(bash('until [ -f done.txt ]; do sleep 5; done')).hookSpecificOutput.permissionDecision, "deny");
  assert.equal(guard({ tool_name: "PowerShell", tool_input: { command: "Start-Sleep -Seconds 60" } }).hookSpecificOutput.permissionDecision, "deny");
  assert.equal(guard(bash("sleep 2m")).hookSpecificOutput.permissionDecision, "deny");
});

test("guard-wait allows short sleeps, background jobs and opt-out", () => {
  assert.equal(guard(bash("sleep 2 && curl -s localhost")), null);
  assert.equal(guard(bash("sleep 120", { run_in_background: true })), null);
  assert.equal(guard(bash("sleep 60 # allow-wait")), null);
  assert.equal(guard(bash("npm test")), null);
  assert.equal(guard({}), null);
});

test("trim-output keeps small output untouched", () => {
  assert.equal(trim({ tool_response: { stdout: "ok", stderr: "", interrupted: false, isImage: false } }), null);
  assert.equal(trim({ tool_response: "not an object" }), null);
});

test("trim-output cuts huge output and saves the full text", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ts-"));
  const big = Array.from({ length: 5000 }, (_, i) => `line ${i} ${"x".repeat(20)}`).join("\n");
  const out = trim({ tool_use_id: "toolu_1", tool_input: { command: "cat big" }, tool_response: { stdout: big, stderr: "", interrupted: false, isImage: false } }, dir);
  const r = out.hookSpecificOutput.updatedToolOutput;
  assert.ok(r.stdout.length < 25000);
  assert.match(r.stdout, /token-saver: .* middle part removed/);
  assert.ok(r.stdout.startsWith("line 0 "));
  assert.ok(r.stdout.trimEnd().endsWith("line 4999 " + "x".repeat(20)));
  assert.equal(r.interrupted, false);
  assert.ok(fs.readFileSync(path.join(dir, "toolu_1.txt"), "utf8").includes("line 2500 "));
});

import { check as ctxWatch } from "../plugins/token-saver/hooks/ctx-watch.mjs";
import { check as chunks } from "../plugins/token-saver/hooks/chunk-read.mjs";

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), "ts-test-"));
function transcript(dir, ctx) {
  const f = path.join(dir, "t.jsonl");
  const usage = { input_tokens: 2, cache_creation_input_tokens: 1000, cache_read_input_tokens: ctx - 1002 };
  fs.writeFileSync(f, JSON.stringify({ type: "user" }) + "\n" + JSON.stringify({ type: "assistant", message: { usage } }) + "\n");
  return f;
}

test("ctx-watch is quiet below the threshold and warns once per step above it", () => {
  const d = tmp();
  assert.equal(ctxWatch({ session_id: "a", transcript_path: transcript(d, 90000) }, d), null);
  const out = ctxWatch({ session_id: "a", transcript_path: transcript(d, 160000) }, d);
  assert.match(out.hookSpecificOutput.additionalContext, /160k/);
  assert.equal(ctxWatch({ session_id: "a", transcript_path: transcript(d, 170000) }, d), null);
  assert.ok(ctxWatch({ session_id: "a", transcript_path: transcript(d, 205000) }, d));
  assert.equal(ctxWatch({ session_id: "a", transcript_path: "missing.jsonl" }, d), null);
});

test("chunk-read warns on the second piece of the same file", () => {
  const d = tmp();
  const b = (command) => ({ session_id: "s", tool_name: "Bash", tool_input: { command } });
  assert.equal(chunks(b('cd "D:/x"; sed -n 1,60p apps/backend/procesos.py'), d), null);
  assert.match(chunks(b("sed -n 225,280p apps/backend/procesos.py; grep -n x y"), d).hookSpecificOutput.additionalContext, /procesos\.py/);
  assert.equal(chunks(b("cat apps/backend/procesos.py"), d), null);
  assert.equal(chunks({ session_id: "s", tool_name: "Read", tool_input: { file_path: "C:\\r\\big.py", offset: 10 } }, d), null);
  assert.ok(chunks({ session_id: "s", tool_name: "Read", tool_input: { file_path: "C:/r/big.py", limit: 50 } }, d));
  assert.equal(chunks({ session_id: "s", tool_name: "Read", tool_input: { file_path: "C:/r/other.py" } }, d), null);
});

import { check as endHandoff } from "../plugins/token-saver/hooks/end-handoff.mjs";

test("end-handoff blocks a big chat that ends asking to continue, once", () => {
  const d = tmp();
  const f = path.join(d, "t.jsonl");
  const write = (ctx, text) => fs.writeFileSync(f, JSON.stringify({ type: "assistant", message: {
    usage: { input_tokens: 1, cache_creation_input_tokens: 0, cache_read_input_tokens: ctx - 1 },
    content: [{ type: "text", text }] } }) + "\n");
  write(360000, "Hecho todo.\n\n¿Creo un repo privado en tu GitHub y subo los commits?");
  assert.equal(endHandoff({ transcript_path: f }).decision, "block");
  assert.equal(endHandoff({ transcript_path: f, stop_hook_active: true }), null);
  write(90000, "¿Sigo con el siguiente?");
  assert.equal(endHandoff({ transcript_path: f }), null);
  write(360000, "Cerrá esta sesión. Prompt listo arriba.");
  assert.equal(endHandoff({ transcript_path: f }), null);
});

import { check as explore, writes } from "../plugins/token-saver/hooks/explore-watch.mjs";

test("explore-watch warns after long reading without writes, and stops once a file changes", () => {
  const d = tmp();
  const call = (ctx, tool_name = "Bash", command = "cat a.py") =>
    explore({ session_id: "e", tool_name, tool_input: { command }, transcript_path: transcript(d, ctx) }, d);
  assert.equal(call(50000), null);
  assert.equal(call(80000), null);
  assert.match(call(95000).hookSpecificOutput.additionalContext, /45k/);
  assert.equal(call(100000), null);
  assert.ok(call(135000));
  assert.equal(call(140000, "Edit"), null);
  assert.equal(call(400000), null);
  assert.ok(writes({ tool_name: "Bash", tool_input: { command: "python - <<'EOF'\nopen(p,'w').write(s)\nEOF" } }));
  assert.ok(writes({ tool_name: "Bash", tool_input: { command: "git add x && git commit -m y" } }));
  assert.equal(writes({ tool_name: "Bash", tool_input: { command: "git grep -n foo; sed -n 1,40p a.py 2>&1" } }), false);
});
