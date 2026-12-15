// Tiny argument parser: positionals plus --flag value / --switch.
export function parse(argv, switches = []) {
  const pos = [], flags = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (!a.startsWith("--")) pos.push(a);
    else if (switches.includes(a.slice(2)) || i + 1 >= argv.length || argv[i + 1].startsWith("--")) flags[a.slice(2)] = true;
    else flags[a.slice(2)] = argv[++i];
  }
  return { pos, flags };
}

export const first = (t) => (t.title || (t.text || "").split("\n")[0] || "").slice(0, 140);
export const line = (t) => `#${t.id} [${t.status}|${String(t.created_at || "").slice(0, 10)}] ${((t.title ? t.title + " | " : "") + (t.text || "")).replace(/\n/g, " ")}`;
