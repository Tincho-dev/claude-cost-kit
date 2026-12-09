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
