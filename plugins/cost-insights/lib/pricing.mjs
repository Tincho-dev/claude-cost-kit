// Estimated list prices in USD per million tokens: [input, output, cacheRead].
// Cache writes are billed at 1.25x input (5-minute TTL) or 2x input (1-hour TTL).
// These are API list prices. On a Pro / Max / Team seat the real bill differs:
// use the numbers to compare chats and projects, not as an invoice.
// Override any entry with --prices <file.json> ({"pattern": [in, out, cacheRead]}).
import fs from "node:fs";

export const DEFAULT_PRICES = [
  // [regex source, input, output, cacheRead]
  ["fable-5-2|mythos-5-2", 8, 40, 0.2],
  ["fable|mythos", 10, 50, 1.0],
  ["opus-5-5|opus-5\\.5", 4, 20, 0.2],
  ["opus-5|opus-4-[5-9]", 5, 25, 0.5],
  ["opus", 15, 75, 1.5],
  ["sonnet-5-5|sonnet-5\\.5", 2, 10, 0.1],
  ["sonnet-5", 2, 10, 0.2],
  ["sonnet", 3, 15, 0.3],
  ["haiku-5-5|haiku-5\\.5", 0.1, 0.5, 0.01],
  ["haiku-4", 1, 5, 0.1],
  ["haiku", 0.8, 4, 0.08],
];

// Bare aliases written by some Claude Code versions map to the current model.
const ALIASES = { opus: "claude-opus-5-5", sonnet: "claude-sonnet-5-5", haiku: "claude-haiku-5-5", fable: "claude-fable-5-2" };

export function loadPrices(file) {
  let table = DEFAULT_PRICES;
  if (file) {
    const extra = JSON.parse(fs.readFileSync(file, "utf8"));
    table = [...Object.entries(extra).map(([k, v]) => [k, ...v]), ...DEFAULT_PRICES];
  }
  const compiled = table.map(([re, i, o, r]) => ({ re: new RegExp(re, "i"), i, o, r }));
  const cache = new Map();
  return function priceFor(model) {
    if (!model || model.startsWith("<")) return null;
    const id = ALIASES[model] || model;
    if (!cache.has(id)) cache.set(id, compiled.find((p) => p.re.test(id)) || null);
    return cache.get(id);
  };
}

export function family(model) {
  const m = /(opus|sonnet|haiku|fable|mythos)/i.exec(model || "");
  return m ? m[1].toLowerCase() : "other";
}

// Cost of one API call from its usage block.
export function callCost(usage, p) {
  const mult = usage.speed === "fast" ? 2 : 1;
  const cw = usage.cache_creation_input_tokens || 0;
  const cw1h = usage.cache_creation?.ephemeral_1h_input_tokens || 0;
  const parts = {
    input: ((usage.input_tokens || 0) * p.i) / 1e6,
    cacheWrite: (((cw - cw1h) * 1.25 + cw1h * 2) * p.i) / 1e6,
    cacheRead: ((usage.cache_read_input_tokens || 0) * p.r) / 1e6,
    output: ((usage.output_tokens || 0) * p.o) / 1e6,
  };
  for (const k in parts) parts[k] *= mult;
  return parts;
}
