/**
 * EDIF 2 0 0 netlists (D0061): the vendor-neutral exchange format OrCAD
 * Capture, Cadence Virtuoso, Altium and others import and export. Written
 * from the EDIF 2 0 0 standard (EIA-548) at netlist level: a library of
 * cells (one per part type, ports = pin numbers), a top cell whose contents
 * are instances (with Value / Footprint properties) and nets joining
 * instance ports. Names that aren't EDIF identifiers use (rename id "name").
 * FITTED: not yet checked against those tools' importers; round-trip tested.
 */
import type { Project } from "@zhinu/core";
import { boardParts } from "./netlist-formats.ts";
import type { NetlistData } from "./netlist-import.ts";
import { atom, children, head, isList, parseSExpr, type SExpr, type SList } from "./sexpr.ts";

/** An EDIF identifier for a name: letters, digits, "_"; must start with a letter. */
function ident(name: string, used: Set<string>): string {
  let id = name.replace(/[^A-Za-z0-9_]/g, "_");
  if (!/^[A-Za-z]/.test(id)) id = `N_${id}`;
  let unique = id;
  for (let n = 2; used.has(unique.toLowerCase()); n++) unique = `${id}_${n}`;
  used.add(unique.toLowerCase());
  return unique;
}
const q = (s: string) => `"${s.replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"`;
const named = (id: string, name: string) => (id === name ? id : `(rename ${id} ${q(name)})`);

export function edifNetlist(project: Project, now = new Date()): string {
  const parts = boardParts(project);
  const lines: string[] = [];
  const top = ident(project.name, new Set());
  const ts = [now.getUTCFullYear(), now.getUTCMonth() + 1, now.getUTCDate(), now.getUTCHours(), now.getUTCMinutes(), now.getUTCSeconds()].join(" ");
  lines.push(`(edif ${top}`, "  (edifVersion 2 0 0)", "  (edifLevel 0)", "  (keywordMap (keywordLevel 0))", `  (status (written (timeStamp ${ts}) (program "Zhinu")))`);
  // Cells: one per distinct set of pin numbers and value (a part type).
  const cellIds = new Set<string>();
  const cells = new Map<string, { id: string; pins: Map<string, string> }>();
  const cellOf = new Map<string, string>();
  for (const p of parts) {
    const pins = [...new Set(p.pins.map((x) => x.num))];
    const key = `${p.value}\u0000${pins.join(",")}`;
    if (!cells.has(key)) {
      const portIds = new Set<string>();
      cells.set(key, { id: ident(p.value || "PART", cellIds), pins: new Map(pins.map((n) => [n, ident(`P${n}`, portIds)])) });
    }
    cellOf.set(p.ref, key);
  }
  lines.push("  (library COMPONENTS", "    (edifLevel 0)", "    (technology (numberDefinition))");
  for (const [key, c] of cells) {
    const value = key.split("\u0000")[0]!;
    lines.push(`    (cell ${named(c.id, value || c.id)} (cellType GENERIC)`, "      (view netlist (viewType NETLIST)", "        (interface");
    for (const [num, id] of c.pins) lines.push(`          (port ${named(id, num)} (direction INOUT))`);
    lines.push("        )))");
  }
  lines.push("  )");
  lines.push("  (library DESIGNS", "    (edifLevel 0)", "    (technology (numberDefinition))", `    (cell ${named(top, project.name)} (cellType GENERIC)`, "      (view netlist (viewType NETLIST)", "        (interface)", "        (contents");
  const instIds = new Set<string>();
  const instOf = new Map<string, string>();
  for (const p of parts) {
    const id = ident(p.ref, instIds);
    instOf.set(p.ref, id);
    const c = cells.get(cellOf.get(p.ref)!)!;
    lines.push(`          (instance ${named(id, p.ref)} (viewRef netlist (cellRef ${c.id} (libraryRef COMPONENTS)))`);
    lines.push(`            (property Value (string ${q(p.value)}))${p.footprint ? ` (property Footprint (string ${q(p.footprint)}))` : ""})`);
  }
  // Nets: pins grouped by net name, two or more pins.
  const nets = new Map<string, { ref: string; pin: string }[]>();
  for (const p of parts) for (const x of p.pins) if (x.net) nets.set(x.net, [...(nets.get(x.net) ?? []), { ref: p.ref, pin: x.num }]);
  const netIds = new Set<string>();
  for (const [name, pins] of nets) {
    if (pins.length < 2) continue;
    lines.push(`          (net ${named(ident(name, netIds), name)} (joined`);
    for (const x of pins) lines.push(`            (portRef ${cells.get(cellOf.get(x.ref)!)!.pins.get(x.pin)!} (instanceRef ${instOf.get(x.ref)!}))`);
    lines.push("          ))");
  }
  lines.push("        ))))", `  (design ${top} (cellRef ${top} (libraryRef DESIGNS)))`, ")", "");
  return lines.join("\n");
}

// ---------- Reading EDIF netlists ----------

/** "(rename ID "name")" or a plain identifier ("&12" style names drop the "&"). */
function nameOf(e: SExpr | undefined): { id: string; name: string } {
  if (!e) return { id: "", name: "" };
  if (isList(e) && head(e) === "rename") {
    const id = atom(e, 1) ?? "";
    const n = e.items[2];
    return { id, name: n && !isList(n) ? n.value : id };
  }
  const v = isList(e) ? atom(e, 1) ?? "" : e.value;
  return { id: v, name: v.replace(/^&/, "") };
}
const find = (l: SList, name: string): SList | undefined => l.items.find((x): x is SList => isList(x) && head(x)?.toLowerCase() === name);
const all = (l: SList, name: string): SList[] => l.items.filter((x): x is SList => isList(x) && head(x)?.toLowerCase() === name);
function deep(l: SList, name: string, out: SList[] = []): SList[] {
  for (const x of l.items) if (isList(x)) (head(x)?.toLowerCase() === name ? out.push(x) : deep(x, name, out));
  return out;
}

/** Parts and nets of an EDIF 2 0 0 netlist (any cell with instances and nets: the design's top cell). */
export function readEdifNetlist(text: string, d: NetlistData): void {
  const root = parseSExpr(text);
  if (head(root)?.toLowerCase() !== "edif") throw new Error("Not an EDIF file");
  // Port names per cell (renamed pin numbers).
  const ports = new Map<string, Map<string, string>>();
  for (const cell of deep(root, "cell")) {
    const cn = nameOf(cell.items[1]).id;
    const m = new Map<string, string>();
    for (const p of deep(cell, "port")) {
      const n = nameOf(p.items[1]);
      m.set(n.id, n.name);
    }
    ports.set(cn, m);
  }
  const contents = deep(root, "contents").find((c) => all(c, "net").length || all(c, "instance").length);
  if (!contents) throw new Error("EDIF: no design contents (instances and nets)");
  const refOf = new Map<string, { ref: string; cell: string }>();
  for (const inst of all(contents, "instance")) {
    const n = nameOf(inst.items[1]);
    const cellRef = deep(inst, "cellref")[0];
    const cell = cellRef ? nameOf(cellRef.items[1]).id : "";
    const prop = (k: string) => {
      const p = all(inst, "property").find((x) => nameOf(x.items[1]).name.toLowerCase() === k);
      const s = p ? find(p, "string") : undefined;
      return s ? atom(s, 1) ?? "" : "";
    };
    refOf.set(n.id, { ref: n.name, cell });
    d.parts.push({ ref: n.name, value: prop("value") || (cell ? nameOf(cellRef!.items[1]).name : ""), footprint: prop("footprint") });
  }
  for (const net of all(contents, "net")) {
    const name = nameOf(net.items[1]).name;
    const pins: { ref: string; pin: string }[] = [];
    for (const pr of deep(net, "portref")) {
      const port = nameOf(pr.items[1]).id;
      const ir = find(pr, "instanceref");
      const inst = ir ? refOf.get(nameOf(ir.items[1]).id) : undefined;
      if (!inst) continue;
      pins.push({ ref: inst.ref, pin: ports.get(inst.cell)?.get(port) ?? port.replace(/^&/, "") });
    }
    d.nets.push({ name, pins });
  }
  void children;
}
