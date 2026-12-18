/**
 * Bus names (KiCad syntax):
 *   vector  "DQ[0..31]"        → DQ0 … DQ31 ("[3..0]" counts down)
 *   group   "{SDA SCL}"        → SDA, SCL
 *   named   "I2C{SDA SCL}"     → I2C.SDA, I2C.SCL
 *   alias   "{PS-QSPI}"        → the members of bus alias PS-QSPI
 *   both    "SFP{SFP}"         → SFP.<each member of alias SFP>
 * Group members may themselves be vectors.
 */

const VECTOR = /^(.*)\[(\d+)\.\.(\d+)\]$/;
const GROUP = /^([^{}]*)\{(.*)\}$/;

export function isBusName(name: string): boolean {
  return VECTOR.test(name) || GROUP.test(name);
}

export function isVectorBus(name: string): boolean {
  return VECTOR.test(name);
}

/** Expand a bus name to its member net names, in order. Non-bus names return [name]. */
export function busMembers(name: string, aliases: Record<string, string[]> = {}, depth = 0): string[] {
  if (depth > 8) return [name];
  const v = VECTOR.exec(name);
  if (v) {
    const [, prefix, a, b] = v as unknown as [string, string, string, string];
    const from = Number(a), to = Number(b);
    const step = from <= to ? 1 : -1;
    const out: string[] = [];
    for (let i = from; ; i += step) {
      out.push(`${prefix}${i}`);
      if (i === to) break;
    }
    return out;
  }
  const g = GROUP.exec(name);
  if (g) {
    const [, prefix, inner] = g as unknown as [string, string, string];
    const items = inner.split(/[\s,]+/).filter(Boolean);
    // Items naming a bus alias expand to its members; then the group's prefix applies.
    const expanded = items.flatMap((m) => (aliases[m] ? aliases[m]! : [m]));
    return expanded.flatMap((m) => busMembers(prefix ? `${prefix}.${m}` : m, aliases, depth + 1));
  }
  return [name];
}

/**
 * How bus members are matched when two buses connect: vectors by position,
 * named groups by the member name without the group's prefix (so SFP0{SFP}
 * and SFP{SFP} match TX_P to TX_P), plain groups by member name.
 */
export function busMatchKeys(name: string, aliases: Record<string, string[]> = {}): string[] {
  const members = busMembers(name, aliases);
  if (VECTOR.test(name)) return members.map((_, i) => `#${i}`);
  const prefix = GROUP.exec(name)?.[1] ?? "";
  return members.map((m) => (prefix && m.startsWith(`${prefix}.`) ? m.slice(prefix.length + 1) : m));
}
