// Usage limits of the Claude accounts: when each comes back and which one to use.
// The message says when it resets ("You've hit your 5-hour limit · resets 6:40am (...)", weekly: "resets Dec 15, 9am"): that local
// time plus a margin; without a readable time, `waitMin` minutes. Waiting for the reset beats retrying every N minutes with a cap
// (it ran out of retries before the reset and dropped the queue).
const LIMIT = ["usage limit", "rate limit", "limit reached", "hit your", "-hour limit", "weekly limit", "overloaded", "529"];
const MARGIN_MS = 2 * 60 * 1000;
const RESET = /resets\s+(?:([a-z]{3})[a-z]*\.?\s+(\d{1,2}),?\s+)?(?:at\s+)?(\d{1,2})(?::(\d{2}))?\s*([ap]m)/i;
const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];

export const isLimit = (text) => LIMIT.some((x) => String(text || "").toLowerCase().includes(x));

export function backAt(text, now, waitMin) {
  const m = RESET.exec(text || "");
  if (!m) return new Date(now.getTime() + waitMin * 60000);
  const [, mon, day, h, mi, ap] = m;
  const t = new Date(now);
  t.setHours((Number(h) % 12) + (ap.toLowerCase() === "pm" ? 12 : 0), Number(mi || 0), 0, 0);
  const mo = mon ? MONTHS.indexOf(mon.toLowerCase()) : -1;
  if (mo >= 0) {
    t.setMonth(mo, Number(day));
    if (t <= now) t.setFullYear(t.getFullYear() + 1);
  } else if (t <= now) t.setDate(t.getDate() + 1);
  return new Date(t.getTime() + MARGIN_MS);
}

export class Accounts {
  constructor(names) { this.names = names; this.until = {}; }
  exhaust(name, when) { this.until[name] = when; }
  free(now) { return this.names.find((n) => !this.until[n] || this.until[n] <= now) || null; }
  next() {
    const n = [...this.names].sort((a, b) => (this.until[a] || 0) - (this.until[b] || 0))[0];
    return [n, this.until[n] || new Date(0)];
  }
}
