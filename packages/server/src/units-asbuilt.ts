/**
 * The as-built part of the session's units.* methods (D0119): rework placed on a design, the unit's nets
 * with that rework, "which units have this bodge", the same rework on other units, scans, the traveler
 * and how serials look. Kept apart from units.ts (D0115) and spread into its handlers.
 */
import { type Actor, asBuilt, asBuiltMarks, asBuiltNets, computeNetlist, describeEvent, describePinOnUnit, type Methods, netNamesOf, placeOf, type Project, resolveScan, statusOf, tracePath, travelerHtml, type UnitAsBuilt, type UnitEventInput, type UnitsData } from "@zhinu/core";
import type { Writer } from "@zhinu/kb";
import { loadSerialConfig, loadUnits, logUnitEvent, saveSerialConfig } from "@zhinu/kb-zhinu";
import type { UnitsHost } from "./units.ts";

type Names = "units.asBuilt" | "units.withRework" | "units.applyRework" | "units.scan" | "units.traveler" | "units.config";
type Handlers = { [M in Names]: (params: Methods[M]["params"], client: { actor: Actor }) => Promise<Methods[M]["result"]> | Methods[M]["result"] };

export interface AsBuiltCtx {
  host: UnitsHost;
  ws(): string;
  openItem(): string | undefined;
  design(item: string | undefined): Project | undefined;
  slotsOf(data: UnitsData, serial: string): { slot: string; item: string; name?: string; occupant?: string }[];
  result(r: { written: boolean; message: string }): string;
  writerOf(a: Actor): Writer;
  /** Looks and writes with no other change to units in between (units.ts). */
  oneChange<T>(f: (root: string) => Promise<T>): Promise<T>;
}

const humanOnly = (a: Actor, what: string) => {
  if (a.kind !== "human") throw new Error(`Only a person can ${what}; propose it in the chat and they apply it`);
};
/** A net name the way the design spells it, and the other spelling: "VIN" and "/VIN" are one net. */
const spellings = (n: string) => {
  const bare = n.replace(/^net:/, "").replace(/^\//, "");
  return [bare, `/${bare}`];
};
const sameRework = (a: { action: string; ref?: string | undefined; from?: string | undefined; to?: string | undefined; value?: string | undefined }, b: typeof a) => a.action === b.action && a.ref === b.ref && a.from === b.from && a.to === b.to && a.value === b.value;

export function asBuiltHandlers(c: AsBuiltCtx): Handlers {
  const { host, ws, openItem, design, slotsOf, result } = c;
  /** What the views show the marks on: the open design (so they line up with what's drawn); none open: the unit's own. */
  const displayOf = (data: UnitsData, serial: string): { project: Project; item: string; mismatch?: string } | undefined => {
    const rec = data.records.get(serial);
    const open = host.open();
    const here = openItem() ?? "";
    if (open) {
      const mismatch = rec?.item !== here ? `${serial} was built from ${rec?.item ?? "no recorded design"}, but the open design is ${here || "unsaved"}: marks are placed by part and pin name` : undefined;
      return { project: open.project, item: here, ...(mismatch ? { mismatch } : {}) };
    }
    const own = design(rec?.item);
    return own && rec?.item ? { project: own, item: rec.item } : undefined;
  };
  return {
    "units.asBuilt": ({ serial, nets, pin, trace }) => {
      host.flush();
      const data = loadUnits(ws());
      const rec = data.records.get(serial);
      if (!rec) throw new Error(`No unit ${serial}`);
      const d = displayOf(data, serial);
      // Nets: the unit's own design when it can be loaded, else what is displayed.
      const netProject = design(rec.item) ?? d?.project;
      const base = netProject ? computeNetlist(netProject).nets : [];
      const out: UnitAsBuilt = {
        serial, design: d?.item ?? "",
        marks: asBuiltMarks(d?.project, d ? netNamesOf(computeNetlist(d.project).nets) : [], data, serial),
        ...(d?.mismatch ? { designMismatch: d.mismatch } : {}),
        ...(!d ? { designMismatch: `no design to place ${serial}'s rework on (nothing open, and ${rec.item ?? "no design"} can't be loaded); it is listed, not drawn` } : {}),
      };
      if ((nets || pin || trace) && netProject) {
        const built = asBuiltNets(netProject, base, data, serial);
        if (nets) out.nets = built;
        if (pin) out.pin = describePinOnUnit(base, built.nets, serial, pin);
        if (trace) out.trace = { result: tracePath(built.nets, trace.from, trace.to) ?? null, asDesigned: tracePath(base, trace.from, trace.to) ?? null };
      }
      return out;
    },
    "units.withRework": ({ target }) => {
      const data = loadUnits(ws());
      // The target as each unit's own design knows it: a net matches under both spellings and through the pins on it.
      const plain = new Set([target, ...spellings(target)]);
      const cache = new Map<string, { names: Set<string>; pins: Set<string> }>();
      const forItem = (item: string | undefined) => {
        const key = item ?? "";
        if (!cache.has(key)) {
          const names = new Set(plain), pins = new Set<string>();
          const p = design(item) ?? host.open()?.project;
          if (p) {
            const nets = computeNetlist(p).nets;
            const place = placeOf(p, netNamesOf(nets), target);
            if (place?.kind === "net") {
              for (const n of nets.filter((x) => x.name === place.name)) for (const x of n.nodes) pins.add(`${x.ref}.${x.pin}`);
              names.add(place.name);
            }
          }
          cache.set(key, { names, pins });
        }
        return cache.get(key)!;
      };
      const units = [...data.records.keys()].sort((a, b) => a.localeCompare(b, undefined, { numeric: true })).flatMap((serial) => {
        const { names, pins } = forItem(data.records.get(serial)?.item);
        const touches = (e: { ref?: string | undefined; from?: string | undefined; to?: string | undefined }) => [e.ref, e.from, e.to].some((x) => x && ([...names].some((n) => x === n || x.startsWith(`${n}.`)) || pins.has(x)));
        const events = asBuilt(data, serial).filter(touches);
        const st = statusOf(data, serial);
        return events.length ? [{ serial, title: data.records.get(serial)?.title ?? serial, ...(st ? { status: st } : {}), events: events.map((e) => ({ id: e.id, text: e.text, line: describeEvent(e) })) }] : [];
      });
      return { target, units };
    },
    "units.applyRework": async ({ from, id, to, force }, client) => {
      humanOnly(client.actor, "apply rework to another unit");
      return c.oneChange(async (root) => {
        const data = loadUnits(root);
        const src = asBuilt(data, from).find((e) => e.id === id);
        if (!src) throw new Error(`${from} has no rework in effect with id ${id}`);
        // The same design, or it means something else: the source's, else the open design's; neither: refuse.
        const expected = data.records.get(from)?.item ?? openItem();
        if (!expected && !force) throw new Error(`${from} names no design and none is open, so I can't tell whether the others match; pass force to apply it anyway`);
        const skipped: string[] = [];
        const targets: string[] = [];
        for (const serial of [...new Set(to)]) {
          const rec = data.records.get(serial);
          if (!rec) throw new Error(`No unit ${serial}`);
          if (serial === from) skipped.push(`${serial} (the source)`);
          else if (asBuilt(data, serial).some((e) => sameRework(e, src))) skipped.push(`${serial} (already has it)`);
          else if (!force && expected && rec.item !== expected) throw new Error(`${serial} was built from ${rec.item ?? "no recorded design"}, not ${expected}; pass force to apply it anyway`);
          else targets.push(serial);
        }
        const applied: { serial: string; id: string }[] = [];
        for (const serial of targets) {
          const ev: UnitEventInput = { kind: "rework", action: src.action, ...(src.ref ? { ref: src.ref } : {}), ...(src.from ? { from: src.from } : {}), ...(src.to ? { to: src.to } : {}), ...(src.value ? { value: src.value } : {}), text: `${src.text} (same as ${from} ${id})`.slice(0, 4000) };
          const r = await logUnitEvent(root, serial, ev, c.writerOf(client.actor));
          result(r);
          applied.push({ serial, id: r.id ?? "" });
          host.changed(serial);
        }
        const what = describeEvent(src).replace(/^\S+ \S+ /, "").replace(/ \[.*$/, "");
        return { applied, message: `${applied.length ? `Applied "${what}" to ${applied.map((a) => a.serial).join(", ")}.` : "Nothing applied."}${skipped.length ? ` Skipped ${skipped.join(", ")}.` : ""}` };
      });
    },
    "units.scan": ({ raw, explicit }) => {
      const root = ws();
      const resolution = resolveScan(loadUnits(root), raw, loadSerialConfig(root), explicit ? { explicit } : {});
      return { resolution, message: resolution.found ? `${resolution.serial}: found (${resolution.how}).` : `${resolution.why}${resolution.creatable ? " Create it from the open cell?" : ""}` };
    },
    "units.traveler": ({ serial }) => {
      const data = loadUnits(ws());
      const record = data.records.get(serial);
      if (!record) throw new Error(`No unit ${serial}`);
      const slots = slotsOf(data, serial).map((s) => ({ slot: s.slot, item: s.item, ...(s.name ? { name: s.name } : {}), ...(s.occupant ? { occupant: s.occupant } : {}) }));
      return { serial, html: travelerHtml({ record, slots, rework: asBuilt(data, serial).map(describeEvent), at: new Date().toISOString() }) };
    },
    "units.config": async ({ set }, client) => {
      if (!set) return loadSerialConfig(ws());
      humanOnly(client.actor, "change how serial numbers look");
      const r = await saveSerialConfig(ws(), set, c.writerOf(client.actor));
      result(r);
      return r.config;
    },
  };
}
