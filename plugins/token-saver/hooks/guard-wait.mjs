#!/usr/bin/env node
// PreToolUse hook (Bash, PowerShell): stop blocking waits in the foreground.
// Every time a sleep/poll loop returns, the model re-reads the whole context.
// Running the same command with run_in_background costs one call when it ends.
// Allow a specific command by adding the comment "# allow-wait".
// Tune with TOKEN_SAVER_MAX_SLEEP (seconds, default 30). TOKEN_SAVER_OFF=1 disables it.
import { readStdin, respond, isMain } from "./io.mjs";

const MAX = Number(process.env.TOKEN_SAVER_MAX_SLEEP || 30);

export function check(input) {
  const ti = input?.tool_input || {};
  const cmd = typeof ti.command === "string" ? ti.command : "";
  if (!cmd || ti.run_in_background || /#\s*allow-wait/.test(cmd)) return null;

  const secs = [];
  for (const re of [/\bsleep\s+(\d+(?:\.\d+)?)\s*([smh]?)\b/gi, /Start-Sleep\s+(?:-s(?:econds)?\s+)?(\d+)/gi, /timeout\s+\/t\s+(\d+)/gi]) {
    for (const m of cmd.matchAll(re)) {
      const unit = (m[2] || "s").toLowerCase();
      secs.push(Number(m[1]) * (unit === "m" ? 60 : unit === "h" ? 3600 : 1));
    }
  }
  const loop = /\b(until|while)\b[\s\S]*?\bdo\b[\s\S]*?\bsleep\b|while\s*\([\s\S]*?Start-Sleep/i.test(cmd);
  const longest = Math.max(0, ...secs);
  if (!loop && longest < MAX) return null;

  return {
    hookSpecificOutput: {
      hookEventName: "PreToolUse",
      permissionDecision: "deny",
      permissionDecisionReason:
        `token-saver: this command waits in the foreground (${loop ? "polling loop" : `sleep ${longest}s`}). ` +
        "Each wake-up re-reads the whole conversation. Run the same command with run_in_background: true and continue " +
        "with other work; you will be notified when it exits (or use Monitor to watch a log). " +
        "If a short foreground wait is really needed, add the comment '# allow-wait' to the command.",
    },
  };
}

if (isMain(import.meta.url) && process.env.TOKEN_SAVER_OFF !== "1") {
  const out = check(await readStdin());
  if (out) respond(out);
}
