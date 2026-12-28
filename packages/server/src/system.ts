/**
 * The session's system.* methods (D0114): blocks for boards, cables and
 * sub-assemblies, and the netlist one layer up. Items are designs in the
 * workspace, named by their folder relative to it (what `Zhinu_Item` holds),
 * so the same system opens the same way from the CLI or another computer.
 */
import { relative } from "node:path";
import { type Actor, blockFields, blockText, connectionsOf, describeConnection, type InterconnectTable, type SystemNetlist, boardInterface, CABLE_FIELDS, interconnectCsv, interconnectProblems, interconnectTable, progress as icProgress, rowState, type CommandCall, crossBoardNets, describeSystem, type Engine, INTERFACE_FIELD, instancePaths, isSystem, isCableDesign, isContactBlock, ITEM_FIELD, type Methods, otherEnd, type Project, qualify, type SystemNet, type SystemRef, systemBlocks, systemNetlist, traceAcrossBoards } from "@zhinu/core";
import { blockLibId, blockSymbol } from "@zhinu/kicad-io";
import { findDesigns, loadDesignAt } from "@zhinu/kb-zhinu";
import { relKey, cellIndex, cellIndexOnce, uniqueCellId, writeNode } from "@zhinu/kb-host";
import { inTestbenchesFolder, isTestbench, readCellReadme } from "@zhinu/kb";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { writerOf } from "./units.ts";
import { projectForRow } from "./cell-table-host.ts";
import { scanWorkspace } from "./workspace.ts";
import { resolveDesignDir } from "@zhinu/kb-zhinu";

type SystemMethod = Extract<keyof Methods, `system.${string}` | `interconnect.${string}`>;
type Handlers = { [M in SystemMethod]: (params: Methods[M]["params"], client: { actor: Actor }) => Promise<Methods[M]["result"]> | Methods[M]["result"] };

export interface SystemHost {
  workspace(): string | undefined;
  engine(): Engine;
  /** The open design's folder (absolute), when it is saved in the workspace. */
  openDir(): string | undefined;
  /** Save the open design first, so other designs see it as it is. */
  flush(): void;
  /** Change the open design through the session's dispatch (agents' edits become proposals, D0041). */
  dispatch(commands: CommandCall[], why: string, client: { actor: Actor }): Promise<{ created: string[] }>;
}

/** Load a design of the workspace by its folder (relative). */
export const loadItem = loadDesignAt;

/** A KiCad library symbol's text under another "Lib:Name" (its units "Name_0_1" follow). */
function renameKicadSymbol(text: string, from: string, to: string): string {
  if (from === to) return text;
  const bare = (x: string) => x.slice(x.indexOf(":") + 1);
  return text.split(`"${from}"`).join(`"${to}"`).split(`"${bare(from)}_`).join(`"${bare(to)}_`);
}

export function systemHandlers(host: SystemHost): Handlers {
  const ws = () => {
    const w = host.workspace();
    if (!w) throw new Error("Systems need a knowledge base; this server has none");
    return w;
  };
  const openItem = () => {
    const d = host.openDir();
    return d ? relKey(ws(), d) : undefined;
  };
  /** Items resolve to the open design's live state, else from disk. */
  const resolver = () => {
    const w = ws(), open = openItem(), cache = new Map<string, Project | undefined>(), index = cellIndexOnce(w);
    return (itemIn: string) => {
      // A block saved before kbSchemaVersion 6 names its design's old folder (Qixi Q0008): follow it.
      const item = resolveDesignDir(w, itemIn, index);
      if (item === open) return host.engine().state;
      if (!cache.has(item)) cache.set(item, loadItem(w, item));
      return cache.get(item);
    };
  };
  let lastRow: string | undefined;
  /** One name for a block's cell however it is linked (a cell id, Qixi Q0007, or an old folder path): its design folder. */
  const canon = () => {
    const w = ws(), seen = new Map<string, string>(), index = cellIndexOnce(w);
    return (item: string) => seen.get(item) ?? (seen.set(item, resolveDesignDir(w, item, index)), seen.get(item)!);
  };
  /** A design folder's id in the session (what `cell.open` takes). */
  const idOf = (item: string) => {
    const w = ws();
    return scanWorkspace(w).find((d) => relKey(w, d.dir) === item)?.id;
  };
  /**
   * The systems the open design is placed in (D0120): every design in the
   * workspace that places blocks and, directly or inside a sub-assembly,
   * places this one. Loads come from the design cache, so this is a few stats
   * per design, not a read.
   */
  const systemsOfOpen = (): SystemRef[] => {
    const w = ws(), open = openItem();
    if (open === undefined) return [];
    const resolve = resolver(), canonical = canon(), index = cellIndexOnce(w);
    const ids = new Map(scanWorkspace(ws()).map((d) => [relKey(ws(), d.dir), d.id]));
    const found: { ref: SystemRef; inside: Set<string> }[] = [];
    for (const item of findDesigns(w)) {
      if (item === open) continue;
      const p = resolve(item);
      if (!p || !isSystem(p)) continue;
      const raw = systemNetlist(p, resolve, { item, canonical });
      // Blocks saved before kbSchemaVersion 6 name the old folder: compare where they are now (Qixi Q0008).
      const sn = { ...raw, instances: raw.instances.map((i) => ({ ...i, item: resolveDesignDir(w, i.item, index) })) };
      const paths = instancePaths(sn, open);
      if (paths.length) found.push({ ref: { item, name: p.name, paths, ...(ids.get(item) ? { id: ids.get(item)! } : {}) }, inside: new Set(sn.instances.filter((i) => i.path).map((i) => i.item)) });
    }
    // A system placed inside another candidate is not a separate answer: prefer the outermost.
    const out = found.filter((c) => !found.some((o) => o !== c && o.inside.has(c.ref.item))).map((c) => c.ref);
    return out;
  };
  const netlist = (row?: string) => {
    host.flush();
    const open = openItem();
    // A configurable system (Qixi Q0007): its table's row fills each option's block (or leaves it out).
    const forRow = projectForRow(ws(), host.openDir(), host.engine().state, row);
    lastRow = forRow.row;
    const sn = systemNetlist(forRow.project, resolver(), { ...(open ? { item: open } : {}), canonical: canon() });
    // Name and pin-count mismatches between connected boards (D0126) are problems like the others.
    const table = interconnectTable(forRow.project, sn, resolver());
    return { ...sn, problems: [...sn.problems, ...interconnectProblems(table)] };
  };
  /** "A1 (Main) J3 ↔ A2 (Power) P1, mated": the connections that carry a board net or connector pin of `path` (D0154). */
  const connectionLines = (t: InterconnectTable, path: string, what: string) => {
    const w = what.replace(/^\//, "");
    const hits = connectionsOf(t, path).filter((c) => c.pins.some((p) => `${c.near.connector}.${p.nearPin}` === what || (!!w && p.nearNet.replace(/^\//, "") === w)));
    return hits.length ? `\nConnection${hits.length === 1 ? "" : "s"}: ${hits.map(describeConnection).join("; ")}` : "";
  };
  /** "A2 (motorboard) J5.1": a pin of a block, ref and board name (D0154). */
  const pinText = (sn: SystemNetlist, p: { path: string; pin: string }) => `${blockText(p.path, sn.instances.find((i) => i.path === p.path)?.name ?? "")} ${p.pin}`;
  const interconnect = () => {
    host.flush();
    const open = openItem(), live = host.engine().state;
    // A configurable system (Q0007): as its default row (the table's first) builds it, like system.netlist.
    const state = projectForRow(ws(), host.openDir(), live, undefined).project;
    const sn = systemNetlist(state, resolver(), { ...(open ? { item: open } : {}), canonical: canon() });
    return { table: interconnectTable(state, sn, resolver()), ic: live.interconnect };
  };

  /**
   * Whether a design's cell is a testbench (Q0016's `testbench_for` in its README): never offered or placed as a block
   * (Qixi Q0023, b17; the one test, `isTestbench`, packages/kb).
   */
  const testbench = (item: string) => {
    const cell = item.replace(/\\/g, "/").replace(/\/views\/schematic\/?$/, "").replace(/\/(hardware|views)\/?$/, "");
    try {
      return isTestbench(readCellReadme(readFileSync(join(ws(), cell, "README.md"), "utf8"))?.meta as Record<string, unknown> | undefined, cell);
    } catch {
      return inTestbenchesFolder(cell); // Q0045: in libraries/testbenches/ even without a readable README
    }
  };

  return {
    "system.items": () => {
      const w = ws(), open = openItem();
      host.flush();
      const ids = new Map(scanWorkspace(w).map((d) => [relKey(w, d.dir), d.id]));
      const index = cellIndex(w); // once: uniqueCellId would stat the whole knowledge base per design
      return findDesigns(w).flatMap((item) => {
        if (testbench(item)) return [];
        const p = item === open ? host.engine().state : loadItem(w, item);
        if (!p) return [];
        let connectors = 0, pins = 0;
        try {
          const iface = boardInterface(p);
          connectors = iface.connectors.length;
          pins = iface.connectors.reduce((n, c) => n + c.pins.length, 0);
        } catch {
          // a design whose netlist can't be computed has no usable interface
        }
        const link = uniqueCellId(w, item, index);
        return [{ item, ...(link && link !== item ? { link } : {}), ...(ids.get(item) ? { id: ids.get(item)! } : {}), name: p.name, connectors, pins, system: isSystem(p), open: item === open }];
      });
    },
    "system.placeBlock": async ({ item: itemIn, at, sheet, contacts }, client) => {
      const e = host.engine();
      const item = resolveDesignDir(ws(), itemIn);
      if (item === openItem()) throw new Error("A design can't contain itself");
      if (testbench(item)) throw new Error(`${itemIn} is a testbench, not a part: it can't be placed (Q0023). Open it to run it`);
      const p = resolver()(item);
      if (!p) throw new Error(`No cell at ${item} in the knowledge base`);
      const iface = boardInterface(p);
      if (!iface.connectors.length) throw new Error(`${p.name} has no connectors (parts J…, P…, CN…, X…, or with the field Zhinu_Interface = yes), so it has nothing to connect to`);
      // The block links its cell by id (Qixi Q0007): it keeps working when the cell moves to another project.
      // (Only an id no other cell carries: else the path, which still resolves.)
      const link = uniqueCellId(ws(), item) ?? item;
      // W for a cable (D0114, batch 32 g5); one connector pin per connector (D0508), or one pin per contact if asked
      // (its own library id, so both kinds of the same cell can sit on one sheet).
      const made = blockSymbol(p.name, link, iface, { cable: isCableDesign(p), ...(contacts ? { contacts: true } : {}) });
      const entry = contacts ? { symbol: { ...made.symbol, libId: `${made.symbol.libId}_contacts` }, kicad: renameKicadSymbol(made.kicad, made.symbol.libId, `${made.symbol.libId}_contacts`) } : made;
      const target = sheet ?? e.state.rootFile;
      const existing = Object.values(e.state.sheets).flatMap((d) => d.symbols).filter((s) => s.libId === entry.symbol.libId).length;
      const pos = at ?? { x: 50.8 + existing * 76.2, y: 76.2 };
      const r = await host.dispatch([{ type: "symbol.place", args: { sheet: target, libSymbol: entry.symbol, kicad: entry.kicad, at: pos, fields: { [ITEM_FIELD]: link, [INTERFACE_FIELD]: iface.hash } } }], `place ${p.name} as a block`, client);
      const uuid = r.created[0] ?? "";
      const ref = Object.values(host.engine().state.sheets).flatMap((d) => d.symbols).find((s) => s.uuid === uuid)?.annotations[0]?.reference ?? "";
      return { uuid, ref };
    },
    "system.updateBlocks": async ({ item }, client) => {
      const e = host.engine();
      const resolve = resolver();
      const updated: string[] = [];
      const cmds: CommandCall[] = [];
      const c = canon();
      for (const it of new Set(systemBlocks(e.state).filter((b) => !item || c(b.item) === c(item)).map((b) => b.item))) {
        const p = resolve(it);
        if (!p) continue;
        const iface = boardInterface(p);
        const blocks = systemBlocks(e.state).filter((b) => b.item === it);
        if (blocks.every((b) => b.interfaceHash === iface.hash)) continue;
        // The blocks' own library ids: a block made from a folder path keeps its id when its link became a cell id (Q0007).
        const libIds = new Set(blocks.map((b) => Object.values(e.state.sheets).flatMap((d) => d.symbols).find((x) => x.uuid === b.uuid)?.libId).filter((x): x is string => !!x && x.startsWith("Zhinu_Blocks:")));
        if (!libIds.size) libIds.add(blockLibId(it));
        const libOf = (id: string) => Object.values(e.state.sheets).map((d) => d.libSymbols[id]).find(Boolean);
        for (const libId of libIds) {
          // Each block keeps its kind: one pin per contact (D0114, an old or `contacts` block) or one per connector (D0508).
          const old = libOf(libId);
          const entry = blockSymbol(p.name, it, iface, { cable: isCableDesign(p), ...(old && isContactBlock(old) ? { contacts: true } : {}) });
          cmds.push({ type: "symbol.updateLibrary", args: { libSymbol: { ...entry.symbol, libId }, kicad: renameKicadSymbol(entry.kicad, entry.symbol.libId, libId), fields: { [INTERFACE_FIELD]: iface.hash } } });
        }
        updated.push(...blocks.map((b) => `${b.ref} (${p.name})`));
      }
      if (cmds.length) await host.dispatch(cmds, "update blocks from their boards' connectors", client);
      return { updated };
    },
    "interconnect.get": () => {
      const { table, ic } = interconnect();
      const states: Record<string, ReturnType<typeof rowState>> = {};
      for (const c of table.connections) for (const p of c.pins) states[p.key] = rowState(ic, p.key, p.hash);
      return { table, states, progress: icProgress(table, ic) };
    },
    "interconnect.setCable": async ({ uuid, partNumber, description, length, stock }, client) => {
      host.flush();
      const state = host.engine().state;
      const block = systemBlocks(state).find((b) => b.uuid === uuid);
      if (!block) throw new Error("No such block");
      const cur = blockFields(state).get(uuid) ?? {};
      const cmds: CommandCall[] = [];
      for (const [name, value] of [[CABLE_FIELDS.partNumber, partNumber], [CABLE_FIELDS.description, description], [CABLE_FIELDS.length, length], [CABLE_FIELDS.stock, stock]] as const) {
        if (value !== undefined && value !== (cur[name] ?? "")) cmds.push({ type: "symbol.setField", args: { uuid, name, value } });
      }
      if (cmds.length) await host.dispatch(cmds, `describe cable ${block.ref}`, client);
      const pn = (partNumber ?? cur[CABLE_FIELDS.partNumber] ?? "").trim(), desc = (description ?? cur[CABLE_FIELDS.description] ?? "").trim();
      if (!pn) return {};
      // One knowledge-base entry per part number, however many cables use it (D0126). The entry keeps its body; only the description line follows the latest edit.
      const root = ws(), id = `cable-part-${pn.replace(/[^\w.-]+/g, "_")}`, path = `parts/cables/${pn.replace(/[^\w.-]+/g, "_")}.md`;
      const body = existsSync(join(root, path)) ? readFileSync(join(root, path), "utf8").replace(/^---[\s\S]*?\n---\n?/, "") : `# ${pn}\n\nA cable part used in this product's harness. Which cables use it: see the interconnect table.\n`;
      const r = await writeNode(root, { path, node: { id, kind: "cable-part", title: desc ? `${pn}: ${desc}` : pn, partNumber: pn, ...(desc ? { description: desc } : {}) }, body }, writerOf(client.actor));
      return { node: path, ...(r.written ? {} : { note: "the knowledge base refused the write (see zhinu kb check)" }) };
    },
    "interconnect.csv": () => {
      const { table, ic } = interconnect();
      return { csv: interconnectCsv(table, ic) };
    },
    "system.netlist": ({ row } = {}) => {
      const sn = netlist(row);
      return { netlist: sn, text: `${lastRow ? `Row ${lastRow}.\n` : ""}${describeSystem(sn)}`, ...(lastRow ? { row: lastRow } : {}) };
    },
    "system.upstream": ({ what, system }) => {
      host.flush();
      const open = openItem();
      const systems = systemsOfOpen();
      const chosen = system ? systems.find((x) => x.item === system) : systems.length === 1 ? systems[0] : undefined;
      if (!chosen) {
        const text = !systems.length ? `${what} stays on this board: no system in the workspace places it` : `This design is in ${systems.length} systems (${systems.map((x) => `${x.name}: ${x.item}`).join("; ")}): say which one with \`system\``;
        return { systems, nets: [], text };
      }
      const sysProject = loadItem(ws(), chosen.item)!;
      const sn = systemNetlist(sysProject, resolver(), { item: chosen.item, canonical: canon() });
      const nets: SystemNet[] = chosen.paths.flatMap((p) => otherEnd(sn, p, what));
      const name = (p: string) => (p ? blockText(p, sn.instances.find((i) => i.path === p)?.name ?? "") : chosen.name);
      const table = interconnectTable(sysProject, sn, resolver());
      const text = nets.length
        ? nets.map((n) => `${chosen.name}: ${n.members.filter((m) => !chosen.paths.includes(m.path)).map((m) => `${name(m.path)}: ${m.net}`).join("; ") || "nothing else named"}  via ${n.pins.map((p) => pinText(sn, p)).join(", ")}`).join("\n") + chosen.paths.map((p) => connectionLines(table, p, what)).join("")
        : `${what} doesn't leave the board in ${chosen.name} (${open ?? "this design"} isn't wired to anything else there on that net or pin)`;
      return { systems, chosen, nets, text };
    },
    "system.trace": ({ from, to, system, options }) => {
      host.flush();
      const open = openItem();
      const e = host.engine();
      let systems: SystemRef[] = [];
      let chosen: SystemRef | undefined;
      let sysProject: Project | undefined;
      let viewPath = "";
      let sysItem = open ?? "";
      if (system && system !== open) {
        systems = systemsOfOpen();
        chosen = systems.find((x) => x.item === system);
        if (!chosen) return { systems, trace: null, text: `The open cell isn't placed in ${system}` };
      } else if (isSystem(e.state)) {
        sysProject = e.state; // a system traces within itself: plain endpoints are its own sheet's, "A2:…" the boards
      } else {
        systems = systemsOfOpen();
        chosen = systems.length === 1 ? systems[0] : undefined;
        if (!chosen) return { systems, trace: null, text: systems.length ? `This design is in ${systems.length} systems (${systems.map((x) => `${x.name}: ${x.item}`).join("; ")}): pass \`system\`` : "This design isn't placed in any system, so there is no other board to trace to" };
      }
      if (chosen) {
        sysProject = loadItem(ws(), chosen.item)!;
        sysItem = chosen.item;
        viewPath = chosen.paths[0]!;
      }
      const { netlist: sn, nets } = crossBoardNets(sysProject!, resolver(), { item: sysItem, canonical: canon() });
      const q = (s: string) => {
        const i = s.indexOf(":");
        return i > 0 && sn.instances.some((x) => x.path === s.slice(0, i)) ? s : qualify(viewPath, s);
      };
      const trace = traceAcrossBoards(nets, q(from), q(to), options) ?? null;
      const name = (p: string) => sn.instances.find((i) => i.path === p)?.name ?? (p || sysProject!.name);
      const text = trace
        ? trace.steps.map((s) => (s.kind === "net" ? `net ${s.name.split(" = ").map((m) => { const i = m.indexOf(":"); return i > 0 && sn.instances.some((x) => x.path === m.slice(0, i)) ? `${blockText(m.slice(0, i), name(m.slice(0, i)))} ${m.slice(i + 1)}` : m; }).join(" = ")}` : s.kind === "part" ? `through ${s.ref} (pin ${s.in} → pin ${s.out})` : `pin ${s.ref}.${s.pin}`)).join("\n")
        : `No path from ${from} to ${to} across the system without crossing power nets`;
      return { systems, ...(chosen ? { chosen } : {}), trace, text };
    },
    "system.otherEnd": ({ path, what }) => {
      const sn = netlist();
      const nets = otherEnd(sn, path, what);
      const name = (p: string) => (p ? blockText(p, sn.instances.find((i) => i.path === p)?.name ?? "") : (sn.instances.find((i) => i.path === "")?.name ?? "system"));
      const text = nets.length
        ? nets.map((n) => `${n.members.filter((m) => m.path !== path).map((m) => `${name(m.path)}: ${m.net}`).join("; ") || "nothing else named"}  via ${n.pins.map((p) => pinText(sn, p)).join(", ")}`).join("\n") + connectionLines(interconnect().table, path, what)
        : `${what} on ${path ? name(path) : "this design"} doesn't leave the board (not on a connector wired in this system)`;
      return { nets, text };
    },
  };
}
