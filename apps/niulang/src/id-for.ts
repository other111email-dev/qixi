/**
 * A cell id from its name: lowercase letters, digits and dashes, not taken yet. Whether the name is taken, the server says
 * (Qixi Q0101); only names that are written otherwise and give the same id ("电机 V2", "音箱 V2") get a number.
 */
export function idFor(name: string, taken: ReadonlySet<string> = new Set()): string {
  const base = name.toLowerCase().normalize("NFKD").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "") || "cell";
  let id = base;
  for (let n = 2; taken.has(id); n++) id = `${base}-${n}`;
  return id;
}
