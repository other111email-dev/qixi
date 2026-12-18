/**
 * The open design as the Plot tab's signal browser sees it (D0123): sheets by
 * the name path KiCad writes in net names ("/", "/Power/"), their parts with
 * pins (from the netlist) and SPICE names (from the run's models).
 */
import type { NetlistResult, Project, SheetInstance, SignalTreeSheet, SimRun } from "@zhinu/core";

export function designSheets(project: Project | undefined, instances: SheetInstance[], sheetName: (path: string) => string, netlist: NetlistResult | undefined, run?: Pick<SimRun, "models">): { sheets: SignalTreeSheet[]; nets: string[] } {
  if (!project || !instances.length) return { sheets: [], nets: [] };
  const pinsOf = new Map<string, Map<string, string>>();
  for (const n of netlist?.nets ?? []) {
    for (const node of n.nodes) {
      const m = pinsOf.get(node.ref) ?? new Map<string, string>();
      m.set(node.pin, node.pinName);
      pinsOf.set(node.ref, m);
    }
  }
  const spiceOf = new Map<string, string[]>();
  for (const m of run?.models ?? []) {
    const ref = m.ref.replace(/[A-Z]$/, (u) => (pinsOf.has(m.ref) ? u : ""));
    spiceOf.set(ref, [...(spiceOf.get(ref) ?? []), m.name]);
  }
  const namePath = new Map<string, string>();
  const pathOf = (inst: SheetInstance): string => {
    const known = namePath.get(inst.path);
    if (known) return known;
    const parent = inst.parent ? instances.find((i) => i.path === inst.parent!.path) : undefined;
    const p = parent ? `${pathOf(parent)}${sheetName(inst.path)}/` : "/";
    namePath.set(inst.path, p);
    return p;
  };
  const byNum = (a: string, b: string) => a.localeCompare(b, undefined, { numeric: true });
  const sheets = instances.map((inst) => {
    const doc = project.sheets[inst.file];
    const refs = new Set<string>();
    for (const s of doc?.symbols ?? []) {
      const ref = (s.annotations.find((a) => a.path === inst.path) ?? s.annotations[0])?.reference;
      if (ref && !ref.startsWith("#")) refs.add(ref);
    }
    return {
      path: pathOf(inst),
      name: inst.parent ? sheetName(inst.path) : project.name,
      parts: [...refs].map((ref) => ({
        ref,
        ...(spiceOf.get(ref) ? { spice: spiceOf.get(ref)! } : {}),
        pins: [...(pinsOf.get(ref) ?? new Map<string, string>())].sort(([a], [b]) => byNum(a, b)).map(([number, name]) => ({ number, ...(name ? { name } : {}) })),
      })),
    };
  });
  return { sheets, nets: (netlist?.nets ?? []).map((n) => n.name).filter((n) => !n.startsWith("unconnected-")) };
}
