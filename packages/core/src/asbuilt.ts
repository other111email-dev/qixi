/**
 * The as-built layer (PLAN §5.20, D0119): what one physical unit really is,
 * compared with its design. Rework is unit data (the unit's log, D0115), never
 * design data, so everything here is derived: nothing in this file changes a
 * design.
 *
 *   asBuiltMarks    the rework in effect, placed on the design (what the viewers draw)
 *   asBuiltNets     the design's nets with the unit's wire and cut rework applied
 *   resolveScan     a scanned traveler / barcode → the unit it names
 *
 * Portable (D0019), plain code, no model (D0009).
 */
import { z } from "zod";
import type { Net, NetNode } from "./connectivity.ts";
import type { Project } from "./model.ts";
import type { Anchor } from "./overlays.ts";
import { findSymbols, pinAnchor } from "./resolve.ts";
import { parseScan } from "./unit-context.ts";
import { asBuilt, SERIAL, type UnitEvent, type UnitsData } from "./units.ts";

export type ReworkEvent = Extract<UnitEvent, { kind: "rework" }>;

/** A place named in a rework event, found in the design: a pin (U3.7), a part (R12) or a net (VIN). */
export type Place = { kind: "pin"; text: string; ref: string; pin: string; anchor: Anchor } | { kind: "part"; text: string; ref: string; anchor: Anchor } | { kind: "net"; text: string; name: string; anchor: Anchor };

/** Find what `text` names in the design. Pins first (a net name may contain a dot), then parts, then nets. */
export function placeOf(project: Project, netNames: Iterable<string>, text: string): Place | undefined {
  const t = text.trim();
  const dot = t.lastIndexOf(".");
  if (dot > 0) {
    const a = pinAnchor(project, t.slice(0, dot), t.slice(dot + 1));
    if (a) return { kind: "pin", text: t, ref: t.slice(0, dot), pin: t.slice(dot + 1), anchor: a };
  }
  const hit = findSymbols(project, t)[0];
  if (hit) return { kind: "part", text: t, ref: t, anchor: { type: "symbol", id: hit.id, path: hit.path } };
  const names = new Set(netNames);
  // "VIN", "/VIN" and "net:VIN" are one net (sheet-prefixed names).
  const bare = t.replace(/^net:/, "").replace(/^\//, "");
  const name = [t, `/${t}`, bare, `/${bare}`].find((n) => names.has(n));
  return name ? { kind: "net", text: t, name, anchor: { type: "net", name } } : undefined;
}

/** One rework entry as the viewers draw it: where, what, and who logged it when. */
export interface AsBuiltMark {
  /** The rework event's id (a click opens its entry in the unit's log). */
  id: string;
  unit: string;
  action: ReworkEvent["action"];
  /** Short text drawn on the design: "bodge U3.7 → R12.1", "R5: 4.7k (was 10k)". */
  label: string;
  /** What the person wrote. */
  text: string;
  by: string;
  model?: string;
  at: string;
  /** Wire and cut: the two ends. Value, add, remove, replace: `at` is the part. */
  from?: Place;
  to?: Place;
  place?: Place;
  /** Value changes: the design's value and the unit's. */
  was?: string;
  now?: string;
  /** Named in the event but not found in this design (shown in the list, not drawn). */
  unplaced: string[];
}

/** The design's value of a part (first copy). */
export function valueOf(project: Project, ref: string): string | undefined {
  const hit = findSymbols(project, ref)[0];
  return hit ? project.sheets[hit.file]?.symbols.find((s) => s.uuid === hit.id)?.fields["Value"] : undefined;
}

/** The marks for a unit's rework in effect (`asBuilt`), placed on `project`; with no design, every mark is there but nothing is placed. */
export function asBuiltMarks(project: Project | undefined, netNames: Iterable<string>, data: UnitsData, serial: string): AsBuiltMark[] {
  const names = [...netNames];
  return asBuilt(data, serial).map((e) => {
    const unplaced: string[] = [];
    const find = (t: string | undefined) => {
      if (!t || !project) return undefined; // no design to place it on: the mark still says what was done
      const p = placeOf(project, names, t);
      if (!p) unplaced.push(t);
      return p;
    };
    const m: AsBuiltMark = { id: e.id, unit: serial, action: e.action, label: "", text: e.text, by: e.by, at: e.at, unplaced, ...(e.model ? { model: e.model } : {}) };
    switch (e.action) {
      case "wire": {
        const from = find(e.from), to = find(e.to);
        if (from) m.from = from;
        if (to) m.to = to;
        m.label = `bodge ${e.from ?? "?"} → ${e.to ?? "?"}`;
        break;
      }
      case "cut": {
        const from = find(e.from ?? e.ref), to = find(e.to);
        if (from) m.from = from;
        if (to) m.to = to;
        m.label = `cut ${e.from && e.to ? `${e.from} – ${e.to}` : (e.ref ?? e.from ?? "")}`;
        break;
      }
      case "value": {
        const p = find(e.ref);
        if (p) m.place = p;
        const was = e.ref && project ? valueOf(project, e.ref) : undefined;
        if (was) m.was = was;
        if (e.value) m.now = e.value;
        m.label = `${e.ref ?? "?"}: ${e.value ?? "?"}${was ? ` (was ${was})` : ""}`;
        break;
      }
      default: {
        const p = find(e.ref);
        if (p) m.place = p;
        if (e.value) m.now = e.value;
        m.label = `${e.action} ${e.ref ?? ""}${e.value ? ` (${e.value})` : ""}`.trim();
      }
    }
    return m;
  });
}

/** "2026-11-19 14:03 by Ben" for tags next to the drawing. */
export const markWho = (m: Pick<AsBuiltMark, "by" | "model" | "at">) => `${m.at.slice(0, 16).replace("T", " ")} ${m.model ? `${m.model} for ${m.by}` : m.by}`;

// ---------------------------------------------------------------- as-built netlist

export interface AsBuiltNets {
  nets: Net[];
  /** What the rework did to the nets, in words. */
  changes: { id: string; text: string }[];
  /** Rework that couldn't be applied to the nets (a cut across a net we can't split, an end not in the design). */
  skipped: { id: string; why: string }[];
}

const pinKey = (n: NetNode) => `${n.ref}.${n.pin}`;

/**
 * The design's nets with a unit's wire and cut rework applied (D0119):
 * - wire A → B joins the nets A and B are on (a pin, or a whole net by name); the joined net keeps
 *   the power net's name, else the first one's.
 * - cut at a pin takes that pin off its net: it gets its own net named "<net>~U3.7" so it shows as
 *   disconnected. A cut "from A to B" can't say which side is which without geometry, so the pin
 *   in `to` is the one taken off, or the pin in `from` when `to` is a net (FITTED convention,
 *   not from KiCad). A cut on a net name alone
 *   is skipped.
 * Events are applied in the order they were logged.
 */
export function asBuiltNets(project: Project, nets: Net[], data: UnitsData, serial: string): AsBuiltNets {
  const names = nets.map((n) => n.name);
  const work = nets.map((n) => ({ ...n, nodes: [...n.nodes] }));
  const changes: AsBuiltNets["changes"] = [];
  const skipped: AsBuiltNets["skipped"] = [];
  const netOfPin = (key: string) => work.find((n) => n.nodes.some((x) => pinKey(x) === key));
  const netOfPlace = (p: Place | undefined) => (!p ? undefined : p.kind === "pin" ? netOfPin(`${p.ref}.${p.pin}`) : p.kind === "net" ? work.find((n) => n.name === p.name) : undefined);

  for (const e of asBuilt(data, serial)) {
    if (e.action === "wire") {
      const a = e.from ? placeOf(project, names, e.from) : undefined, b = e.to ? placeOf(project, names, e.to) : undefined;
      const na = netOfPlace(a), nb = netOfPlace(b);
      if (!na || !nb) {
        skipped.push({ id: e.id, why: `wire ${e.from ?? "?"} → ${e.to ?? "?"}: ${!na ? e.from : e.to} is not a pin or net of the design` });
        continue;
      }
      if (na === nb) {
        changes.push({ id: e.id, text: `wire ${e.from} → ${e.to}: already on ${na.name}` });
        continue;
      }
      const keep = na.power || !nb.power ? na : nb, drop = keep === na ? nb : na;
      keep.nodes.push(...drop.nodes);
      keep.power ||= drop.power;
      work.splice(work.indexOf(drop), 1);
      changes.push({ id: e.id, text: `wire ${e.from} → ${e.to}: ${drop.name} joined into ${keep.name}` });
    } else if (e.action === "cut") {
      // The pin taken off: `to` when it is a pin, else `from`, else `ref` (the other end may be a net name).
      const target = [e.to, e.from, e.ref].map((t) => (t ? placeOf(project, names, t) : undefined)).find((x) => x?.kind === "pin");
      if (target?.kind !== "pin") {
        skipped.push({ id: e.id, why: `cut ${e.ref ?? e.from ?? "?"}: only a cut at a pin can be applied to the nets` });
        continue;
      }
      const key = `${target.ref}.${target.pin}`;
      const n = netOfPin(key);
      if (!n) {
        skipped.push({ id: e.id, why: `cut: ${key} is on no net` });
        continue;
      }
      const node = n.nodes.find((x) => pinKey(x) === key)!;
      n.nodes = n.nodes.filter((x) => x !== node);
      work.push({ name: `${n.name}~${key}`, nodes: [node], power: false });
      changes.push({ id: e.id, text: `cut: ${key} taken off ${n.name}` });
    }
  }
  return { nets: work, changes, skipped };
}

/** Where a pin is on this unit vs the design: "on MB-7 U3.7 is on VIN+SENSE (design: VIN)" for the net view. */
export function describePinOnUnit(designNets: Net[], built: Net[], serial: string, key: string): string {
  const on = (nets: Net[]) => nets.find((n) => n.nodes.some((x) => pinKey(x) === key));
  const was = on(designNets), now = on(built);
  if (!now) return `${key} is not on any net.`;
  const others = now.nodes.filter((x) => pinKey(x) !== key).map(pinKey);
  const list = others.length ? `connected to ${others.slice(0, 12).join(", ")}${others.length > 12 ? ` and ${others.length - 12} more` : ""}` : "connected to nothing else";
  const diff = was && was.name !== now.name ? ` (as designed: net ${was.name})` : "";
  return `On ${serial}, ${key} is on net ${now.name}${diff}, ${list}.`;
}

// ---------------------------------------------------------------- scans

/** How serials look in this workspace (units/README.md front matter, D0119). */
export const SerialConfig = z.object({
  /** Printed in front of the number; a scan without it still finds the unit ("0042" → "MB-0042"). */
  prefix: z.string().max(40).optional(),
  /** A regular expression the whole scan must match; its first capture group (else the whole match) is the serial. */
  pattern: z.string().max(200).optional(),
});
export type SerialConfig = z.infer<typeof SerialConfig>;

export type ScanResolution =
  | { found: true; serial: string; how: string }
  | { found: false; serial?: string; why: string; /** Can be created from the open design with this serial. */ creatable: boolean; candidates: string[] };

/**
 * A scanned traveler or barcode → a unit. The text may be a plain serial, JSON or key=value pairs
 * with a serial in them (D0070's `parseScan`), or whatever the workspace's pattern says. Tries,
 * in order: exact serial, the configured pattern's capture, the prefix added, a case-insensitive match.
 */
export function resolveScan(data: UnitsData, raw: string, config: SerialConfig = {}, opts: { explicit?: boolean } = {}): ScanResolution {
  const parsed = parseScan(raw);
  const candidates: string[] = [];
  const add = (s: string | undefined) => {
    const t = s?.trim();
    if (t && !candidates.includes(t)) candidates.push(t);
  };
  add(parsed.id);
  if (config.pattern) {
    try {
      const m = new RegExp(config.pattern).exec(raw.trim());
      if (m) add(m[1] ?? m[0]);
    } catch {
      // a bad pattern in the config is reported by the host; the plain serial still works
    }
  }
  for (const c of [...candidates]) if (config.prefix && !c.startsWith(config.prefix)) add(`${config.prefix}${c}`);
  const serials = [...data.records.keys()];
  for (const c of candidates) if (data.records.has(c)) return { found: true, serial: c, how: c === parsed.id ? "serial" : "pattern or prefix" };
  for (const c of candidates) {
    const hit = serials.find((s) => s.toLowerCase() === c.toLowerCase());
    if (hit) return { found: true, serial: hit, how: "serial (case ignored)" };
  }
  // Offer to create a unit only when the text looks like one of this workspace's serials: it matches the
  // configured pattern, or is written with the prefix; with neither configured, only when a person typed it
  // into a unit field (a traveler number scanned anywhere else is not a serial, D0070).
  const matched = config.pattern ? (() => { try { return new RegExp(config.pattern).exec(raw.trim()); } catch { return null; } })() : undefined;
  const looksLike = (c: string) => (matched ? (matched[1] ?? matched[0]) === c : false) || (!!config.prefix && c === parsed.id && c.startsWith(config.prefix)) || (!config.pattern && !config.prefix && !!opts.explicit);
  const guess = candidates.find((c) => SERIAL.test(c) && looksLike(c)) ?? candidates.find((c) => SERIAL.test(c));
  return guess
    ? { found: false, serial: guess, why: `No unit with serial ${guess}.`, creatable: looksLike(guess), candidates: serials.filter((s) => s.toLowerCase().includes(guess.toLowerCase()) || guess.toLowerCase().includes(s.toLowerCase())).slice(0, 5) }
    : { found: false, why: `"${raw.trim().slice(0, 60)}" can't be a serial number (letters, digits, . _ - only).`, creatable: false, candidates: [] };
}

/** The nets of a design as the viewer knows them (names), for placing rework. */
export const netNamesOf = (nets: Net[]) => nets.map((n) => n.name);
