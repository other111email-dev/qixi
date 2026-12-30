/**
 * The session's units.* methods (D0115): board and assembly records in the
 * workspace's `units/`, written through the knowledge base engine so every
 * entry is checked and carries its writer (D0111, D0016).
 */
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import { applyRow, pickRow, rowChoices, type Actor, asBuilt, checkInstall, computeNetlist, describeUnit, designHash, findUnits, type Methods, nextSerial, type Project, statusOf, systemBlocks, timeline, type UnitsData, unitTree, whereInstalled } from "@zhinu/core";
import { cellOfDesignDir, UNITS_DIR, type Writer } from "@zhinu/kb";
import { createUnit, loadUnits, logUnitEvent, resolveDesignDir } from "@zhinu/kb-zhinu";
import { readTable } from "./cell-table-host.ts";
import { asBuiltHandlers } from "./units-asbuilt.ts";
import { loadItem } from "./system.ts";
import { cellIndexOnce, foldersStay, inTurn, relKey, unitHome } from "@zhinu/kb-host";

type UnitsMethod = Extract<keyof Methods, `units.${string}`>;
type Handlers = { [M in UnitsMethod]: (params: Methods[M]["params"], client: { actor: Actor }) => Promise<Methods[M]["result"]> | Methods[M]["result"] };

export interface UnitsHost {
  workspace(): string | undefined;
  /** The open design (live state) and its folder, if one is open in the workspace. */
  open(): { project: Project; dir?: string } | undefined;
  /** Makes the open cell's folder when it has none yet (a test design or a KiCad file nobody has changed); looking never does (Q0062). */
  makeFolder?(): void;
  flush(): void;
  changed(serial: string): void;
  /** An image sent in the chat, by the page's id (D0144). */
  image?(id: string): { mediaType: "image/png" | "image/jpeg"; data: string } | undefined;
}

/** Who writes, for the knowledge base engine (agents by model, for their person). */
export function writerOf(a: Actor): Writer {
  return a.kind === "human" ? { kind: "human", id: a.id } : { kind: "agent", id: a.model, model: a.model, provider: a.provider, ...(a.onBehalfOf ? { onBehalfOf: a.onBehalfOf } : {}) };
}

export function unitsHandlers(host: UnitsHost): Handlers {
  const ws = () => {
    const w = host.workspace();
    if (!w) throw new Error("Unit records need a knowledge base; this server has none");
    return w;
  };
  const openItem = () => {
    const o = host.open();
    return o?.dir ? relKey(ws(), o.dir) : undefined;
  };
  const design = (item: string | undefined): Project | undefined => {
    if (!item) return undefined;
    if (item === openItem()) return host.open()!.project;
    return loadItem(ws(), item);
  };
  /** Slots of a unit: the blocks of its design (a system), with what is in each now. */
  const slotsOf = (data: UnitsData, serial: string) => {
    const rec = data.records.get(serial);
    // The parent's row (Qixi Q0007) fills its options: a slot holds the row's cell, or is gone (none).
    const p0 = design(rec?.item);
    let p = p0;
    try {
      p = p0 && rec?.item ? applyRow(p0, tableOf(rec.item), rec.row).project : p0;
    } catch {
      p = p0; // a row the table no longer has: the design's own blocks
    }
    const tree = unitTree(data, serial);
    const blocks = p ? systemBlocks(p) : [];
    const known = new Set(blocks.map((b) => b.ref));
    const names = new Map<string, string | undefined>();
    const nameOf = (item: string) => {
      if (!names.has(item)) names.set(item, design(item)?.name);
      return names.get(item);
    };
    const index = cellIndexOnce(ws());
    const extra = tree.children.filter((c) => c.slot && !known.has(c.slot)).map((c) => ({ slot: c.slot!, item: c.record?.item ?? "" }));
    return [...blocks.map((b) => ({ slot: b.ref, item: resolveDesignDir(ws(), b.item, index) })), ...extra].map((s) => {
      const occ = tree.children.find((c) => c.slot === s.slot)?.serial;
      const name = s.item ? nameOf(s.item) : undefined;
      return { ...s, ...(name ? { name } : {}), ...(occ ? { occupant: occ } : {}) };
    });
  };
  /** A cell's table (Q0007) from its design folder; none: undefined. */
  const tableOf = (item: string) => {
    const cell = cellOfDesignDir(resolveDesignDir(ws(), item));
    return cell ? readTable(ws(), cell) : undefined;
  };
  const result = (r: { written: boolean; message: string }) => {
    if (!r.written) throw new Error(r.message);
    return r.message;
  };

  /**
   * One change at a time to what is in what, and to rework that is copied or taken back (batch 47 item 5): each looks at
   * the records and then writes, with waits in between, so of two at the same moment both saw the slot empty and the last
   * one stayed. The second now looks when the first is done, and is told what it finds. The whole knowledge base, as a
   * move touches two assemblies. Inside it only `logUnitEvent` takes turns of its own (the unit's log, then the files).
   */
  const oneChange = <T>(f: (root: string) => Promise<T>): Promise<T> => {
    const root = ws();
    return inTurn(`unit-change:${resolve(root)}`, () => f(root));
  };

  return {
    "units.list": ({ query }) => {
      const data = loadUnits(ws());
      const serials = query ? findUnits(data, query) : [...data.records.keys()].sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
      return serials.map((serial) => {
        const r = data.records.get(serial)!;
        const where = whereInstalled(data, serial);
        const st = statusOf(data, serial);
        return {
          serial, type: r.type, title: r.title ?? serial,
          ...(r.item ? { item: r.item } : {}), ...(r.design ? { design: r.design } : {}), ...(r.revision ? { revision: r.revision } : {}),
          ...(st ? { status: st } : {}), ...(where ? { installedIn: where } : {}),
          rework: asBuilt(data, serial).length, events: timeline(data, serial).length,
        };
      });
    },
    "units.get": ({ serial }) => {
      const data = loadUnits(ws());
      const record = data.records.get(serial);
      if (!record) throw new Error(`No unit ${serial}`);
      const where = whereInstalled(data, serial);
      const st = statusOf(data, serial);
      return {
        record, ...(st ? { status: st } : {}), ...(where ? { installedIn: where } : {}),
        tree: unitTree(data, serial), timeline: timeline(data, serial), asBuilt: asBuilt(data, serial),
        slots: slotsOf(data, serial), text: describeUnit(data, serial),
      };
    },
    "units.create": async ({ serial, prefix, type, item, revision, row: rowIn, title, notes, dut }, client) => {
      const root = ws();
      // The unit is this cell's, so the cell gets its folder: without one the unit would be filed with no cell, and nobody told.
      if (!item) host.makeFolder?.();
      host.flush();
      const it = item ?? openItem();
      const p = design(it);
      if (it && !p) throw new Error(`No cell at ${it} in the knowledge base`);
      // A configurable cell's unit records its row (Qixi Q0007): which SKU or variant was built.
      const table = it ? tableOf(it) : undefined;
      if (table?.rows.length && !rowIn) throw new Error(`${it} has a table: say which row this unit is (row: ${table.rows.map((r) => r.row).join(", ")})`);
      const row = rowIn && table ? pickRow(table, rowIn)?.row : undefined;
      if (rowIn && !table) throw new Error(`${it ?? "This cell"} has no table, so no row "${rowIn}"`);
      let hash: string | undefined;
      try {
        hash = p ? designHash(p, computeNetlist(p)) : undefined;
      } catch {
        hash = undefined;
      }
      // The cell is the one open when this was asked for; the serial is found in its turn, so two asked for at once don't get the same.
      const stay = it ? foldersStay(root, [`${it}/record.md`]) : undefined;
      const { s, message } = await inTurn(`unit-new:${resolve(root)}`, async () => {
        stay?.();
        const s = serial ?? nextSerial(loadUnits(root).records.keys(), prefix ?? (type === "assembly" ? "A-" : type === "board" ? "B-" : type === "cable" ? "W-" : "U-"));
        const r = await createUnit(root, { serial: s, type, ...(it ? { item: it } : {}), ...(p ? { design: p.name } : {}), ...(revision ? { revision } : {}), ...(row ? { row } : {}), ...(hash ? { designHash: hash } : {}), ...(title ? { title } : {}), ...(notes ? { notes } : {}), ...(dut ? { dut } : {}) }, writerOf(client.actor));
        return { s, message: result(r) };
      });
      host.changed(s);
      return { serial: s, message };
    },
    "units.log": async ({ serial, event }, client) => {
      if (event.kind === "install" || event.kind === "remove") throw new Error("Use units.install / units.remove: they check the slot");
      const write = async (root: string) => {
        const r = await logUnitEvent(root, serial, event, writerOf(client.actor));
        const message = result(r);
        host.changed(serial);
        return { id: r.id ?? "", message };
      };
      if (event.kind !== "rework") return write(ws());
      // Rework being copied to this unit at the same moment then sees it.
      if (!event.reverts) return oneChange(write);
      // Taking rework back: once, and only what is there.
      const reverts = event.reverts;
      return oneChange(async (root) => {
        const data = loadUnits(root);
        if (!data.records.has(serial)) throw new Error(`No unit ${serial}`);
        if (!asBuilt(data, serial).some((e) => e.id === reverts)) {
          const by = data.logs.get(serial)?.find((e) => e.kind === "rework" && e.reverts === reverts);
          throw new Error(by ? `Not taken back: rework ${reverts} of ${serial} was already taken back by ${by.model ? `${by.model} for ${by.by}` : by.by} (${by.at.slice(0, 16).replace("T", " ")} UTC)` : `Not taken back: ${serial} has no rework ${reverts}`);
        }
        return write(root);
      });
    },
    // A photo filed in the unit's record (D0144): the file next to its log, and a "photo" link with who and when.
    "units.photo": async ({ serial, image: given, id, caption }, client) => {
      const root = ws();
      const image = given ?? (id ? host.image?.(id) : undefined);
      if (!image) throw new Error(id ? `No recent image ${id}` : "Give the photo, or the id of one sent in the chat");
      if (!/^[\w.-]{1,80}$/.test(serial)) throw new Error(`Not a unit serial: ${serial}`);
      const home = unitHome(root, serial);
      if (!home || !existsSync(join(root, home, "record.md"))) throw new Error(`No unit ${serial}`);
      if (image.mediaType !== "image/jpeg" && image.mediaType !== "image/png") throw new Error("Only JPEG or PNG photos");
      const bytes = Buffer.from(image.data, "base64");
      if (bytes.length > 8_000_000) throw new Error("Photo too big (8 MB at most)");
      const at = new Date().toISOString();
      const name = `photos/${at.replace(/[:.]/g, "-")}.${image.mediaType === "image/png" ? "png" : "jpg"}`;
      mkdirSync(join(root, home, "photos"), { recursive: true });
      writeFileSync(join(root, home, name), bytes);
      const text = (caption?.trim() || "photo").slice(0, 400);
      const r = await logUnitEvent(root, serial, { kind: "link", rel: "photo", to: `${home}/${name}`, text }, writerOf(client.actor), at);
      const message = result(r);
      host.changed(serial);
      return { path: `${home}/${name}`, id: r.id ?? "", message: `Filed in ${serial}: ${text} (${message})` };
    },
    "units.install": ({ parent, slot, child, move, text }, client) => oneChange(async (root) => {
      const data = loadUnits(root);
      const slotItem = slotsOf(data, parent).find((s) => s.slot === slot)?.item;
      // A slot the parent's row leaves empty (an option with "none", Q0007) takes nothing.
      const parentRec = data.records.get(parent);
      if (parentRec?.item && parentRec.row) {
        const t = tableOf(parentRec.item);
        const r = t?.rows.find((x) => x.row === parentRec.row);
        const opt = t && r ? t.options.find((o) => o.part === slot) : undefined;
        if (t && r && opt && rowChoices(t, r).get(opt.id) === null) throw new Error(`Not installed: ${parent} is row ${r.row}, which leaves slot ${slot} (${opt.id}) empty`);
      }
      // Compared as design folders: a block links its cell by id (Q0007), a record names its folder (maybe an old one).
      const childItem = data.records.get(child)?.item;
      if (slotItem && childItem && resolveDesignDir(root, childItem) !== slotItem) throw new Error(`Not installed: slot ${slot} of ${parent} takes ${slotItem}, but ${child} is ${childItem}`);
      const ok = checkInstall(data, parent, slot, child, { ...(move ? { move } : {}) });
      if (!ok.ok) throw new Error(`Not installed: ${ok.reason}`);
      const w = writerOf(client.actor);
      const msgs: string[] = [];
      if (ok.moveFrom) msgs.push(result(await logUnitEvent(root, ok.moveFrom.parent, { kind: "remove", slot: ok.moveFrom.slot, child, reason: `moved to ${parent} ${slot}` }, w)));
      msgs.push(result(await logUnitEvent(root, parent, { kind: "install", slot, child, ...(text ? { text } : {}) }, w)));
      for (const s of [parent, child, ...(ok.moveFrom ? [ok.moveFrom.parent] : [])]) host.changed(s);
      return { message: `${child} is now in ${parent} ${slot}${ok.moveFrom ? ` (taken out of ${ok.moveFrom.parent} ${ok.moveFrom.slot})` : ""}.${msgs.some((m) => /problem/.test(m)) ? `\n${msgs.join("\n")}` : ""}` };
    }),
    "units.remove": ({ parent, slot, reason }, client) => oneChange(async (root) => {
      const data = loadUnits(root);
      const child = unitTree(data, parent).children.find((c) => c.slot === slot)?.serial;
      if (!child) {
        // Who took it out, when somebody did: two may have asked at the same moment.
        const out = data.logs.get(parent)?.filter((e) => e.kind === "remove" && e.slot === slot).at(-1);
        throw new Error(`Not removed: nothing is in ${parent} ${slot}${out && out.kind === "remove" ? `. ${out.child} was taken out of it by ${out.model ? `${out.model} for ${out.by}` : out.by} (${out.at.slice(0, 16).replace("T", " ")} UTC)` : ""}`);
      }
      result(await logUnitEvent(root, parent, { kind: "remove", slot, child, ...(reason ? { reason } : {}) }, writerOf(client.actor)));
      host.changed(parent);
      host.changed(child);
      return { child, message: `${child} removed from ${parent} ${slot}.` };
    }),
    ...asBuiltHandlers({ host, ws, openItem, design, slotsOf, result, writerOf, oneChange }),
  };
}
