/** The wired-up view's methods (`wiring.*`, batch 45 N): the cell's `views/breadboard/wiring.json`, else one made by rule. */
import { closeSync, constants, mkdirSync, openSync, rmSync, writeFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { Actor, type BreadboardPlace, type CodeMethods, CONNECT_FILE, fnv1a64, type NetlistResult, PLACE_FILE, type Project, type Wiring, WIRING_FILE, WIRING_LOG_FILE, type WiringLogEntry, type WiringPart, type WiringView, upgradeWiring, wiringOnly } from "@zhinu/core";
import { BREADBOARD_VIEW } from "@zhinu/kb";
import { cellIndex } from "@zhinu/kb-host";
import { z } from "zod";
import { notLinked, readPlain, writeFileWhole } from "./programs.ts";
import { BREADBOARD, breadboardConnect, checkWiring, layOut, renamed, wiringParts, wrongEnds } from "./wiring.ts";
import { cellShape, jsonProblem, libraryShapes, withShape } from "./wiring-shapes.ts";

const WIRING_MAX = 1024 * 1024;
const num = z.number().finite();
const End = z.object({ ref: z.string().max(80), point: z.string().max(40) });
const WiringSchema = z.object({
  schemaVersion: z.literal(2),
  parts: z.array(z.object({ ref: z.string().max(80), shape: z.string().max(200).optional(), params: z.record(z.string(), z.union([z.number(), z.string().max(200)])).optional(), at: z.tuple([num, num, num]), turn: num })).max(500),
  wires: z.array(z.object({ net: z.string().max(400), colour: z.string().regex(/^#[0-9a-fA-F]{6}$/), from: End, to: End })).max(2000),
});
const PlaceSchema = z.object({
  schemaVersion: z.literal(1), at: z.tuple([num, num, num]), turn: num,
  parts: z.record(z.string().max(80), z.object({ instance: z.string().min(1).max(300) })),
  saved: z.object({ by: Actor, at: z.string().max(40) }).optional().catch(undefined),
});
const KeptSchema = WiringSchema.extend({ saved: z.object({ by: Actor, at: z.string().max(40), why: z.string().max(1000).optional() }).optional().catch(undefined) });

/** Written by a newer Qixi: its version is one this one can't read, so nothing here may take its place. */
function newer(text: string, known = 2): boolean {
  try {
    const v = (JSON.parse(text) as { schemaVersion?: unknown } | null)?.schemaVersion;
    return typeof v === "number" && v > known;
  } catch {
    return false;
  }
}
const keptOf = (text: string): Wiring => KeptSchema.parse(upgradeWiring(JSON.parse(text))) as Wiring;

export interface WiringHost {
  project: () => Project;
  netlist: () => NetlistResult;
  /** The open cell's schematic folder in the knowledge base, when it has one. */
  dir: () => string | undefined;
  /** Gives the open cell its folder first, one that was only opened from a KiCad file: keeping a breadboard makes it, as writing a program does. */
  make?: () => void;
  /** The knowledge base's folder, for its libraries' shapes. */
  kb: () => string | undefined;
  /** The open cell's kept breadboard is another one now. */
  changed?: () => void;
}

type Handlers = { [M in "wiring.get" | "wiring.write" | "wiring.place"]: (params: CodeMethods[M]["params"], client: { actor: Actor }) => CodeMethods[M]["result"] };

export function wiringHandlers(host: WiringHost): Handlers {
  const file = () => {
    const d = host.dir();
    return d && basename(d) === "schematic" && basename(dirname(d)) === "views" ? join(dirname(d), BREADBOARD_VIEW, WIRING_FILE) : undefined;
  };
  /** The kept file's text. From the cell's folder down: its views, breadboard and the file itself, none of them a link. */
  const kept = (): string | undefined => {
    const f = file();
    return f && readPlain(dirname(dirname(dirname(f))), ["views", BREADBOARD_VIEW], WIRING_FILE, WIRING_MAX);
  };
  const cell = () => { const f = file(); return f && dirname(dirname(dirname(f))); };
  /** The parts of the cell's own assembly: their ids and names, and the cell each is one of; undefined: it has no assembly. */
  const assembly = (): { id: string; name: string; cell: string }[] | undefined => {
    const c = cell(), text = c && readPlain(c, ["views", "assembly"], "assembly.jsonl", 16 * 1024 * 1024);
    if (text === undefined) return undefined;
    const lines = text.split("\n").flatMap((l) => {
      try { return [JSON.parse(l) as { kind?: unknown; id?: unknown; name?: unknown; cell?: unknown; assembly?: unknown } | null]; } catch { return []; }
    });
    // An instance's line carries the assembly's id before its own (kb view-3d.ts); Niulang and place.json use its own.
    const asm = lines.find((x) => x?.kind === "assembly")?.assembly, front = typeof asm === "string" ? `${asm}.` : "";
    return lines.flatMap((x) => (x?.kind === "instance" && typeof x.id === "string" && typeof x.cell === "string" ? [{ id: x.id.startsWith(front) ? x.id.slice(front.length) : x.id, name: String(x.name ?? x.cell), cell: x.cell }] : []));
  };
  /** The shape of one of the assembly's parts, with where its wires go; why not, in words. */
  const shapeIn = (instance: string, of = assembly()) => {
    const i = of?.find((x) => x.id === instance), kb = host.kb();
    if (!i) throw new Error(`the assembly has no part "${instance.slice(0, 80)}"${of ? ` (it has ${of.map((x) => `${x.name}: ${x.id}`).join(", ") || "none"})` : ": this cell has no assembly"}`);
    const at = kb && cellIndex(kb).find((x) => x.id === i.cell)?.dir;
    const s = kb && at !== undefined ? cellShape(kb, at, i.name) : undefined;
    if (!s) throw new Error(`${i.name} doesn't say where its wires go: its cell has no views/3d/${CONNECT_FILE}`);
    return s;
  };
  const placeText = () => { const c = cell(); return c && readPlain(c, ["views", BREADBOARD_VIEW], PLACE_FILE, WIRING_MAX); };
  const place = (text: string | undefined): BreadboardPlace | undefined => {
    if (text === undefined) return undefined;
    if (newer(text, 1)) throw new Error("it was written by a newer Qixi");
    return PlaceSchema.parse(JSON.parse(text)) as BreadboardPlace;
  };
  /** The schematic's parts with their shapes: the assembly's own where a part is one of its parts, else the library's. */
  const shaped = (found: WiringPart[], shapes: ReturnType<typeof libraryShapes>, notes: string[]) => {
    let at: BreadboardPlace | undefined, text: string | undefined;
    const unplaced: string[] = [];
    try { at = place((text = placeText())); } catch (e) { notes.push(`Where the breadboard stands in the assembly can't be read (${PLACE_FILE}): ${jsonProblem(e)}`); }
    const all = found.map((p) => {
      const i = at?.parts[p.ref]?.instance;
      if (i !== undefined) try { return withShape(p, new Map([[p.kind, shapeIn(i)]])); } catch (e) { notes.push(`${p.ref} is drawn beside the breadboard, not in the assembly: ${jsonProblem(e)}`); unplaced.push(p.ref); }
      return withShape(p, shapes);
    });
    return { parts: all, stands: { ...(at ? { place: at } : {}), ...(text !== undefined ? { placeHash: fnv1a64(text) } : {}), ...(unplaced.length ? { unplaced } : {}) } };
  };
  const get = (fresh: boolean): WiringView => {
    const found = wiringParts(host.project(), host.netlist()), notes = found.notes;
    const shapes = libraryShapes(host.kb(), notes), { parts, stands } = shaped(found.parts, shapes, notes);
    // The library's breadboard has 30 columns; a longer one is a stand-in.
    const lib = shapes.get("breadboard"), own = (columns: number) => (columns === 30 ? lib : undefined);
    const board = (columns: number) => own(columns)?.connect ?? breadboardConnect(columns);
    const main = parts.find((p) => p.kind === "board")?.board, noRun = main && wiringOnly(main);
    let text: string | undefined;
    try {
      text = kept();
    } catch (e) {
      if (!fresh) notes.push(`The kept ${WIRING_FILE} isn't used, so this one is laid out by rule: ${(e as Error).message}`);
    }
    const common = { ...(found.left.length ? { left: found.left } : {}), ...(found.danger.length ? { danger: found.danger } : {}), ...(Object.keys(found.volts).length ? { volts: found.volts } : {}), ...(text !== undefined ? { hash: fnv1a64(text) } : {}), ...(noRun ? { noRun } : {}), ...stands };
    const byRule = () => {
      const l = layOut(parts, board), columns = Number(l.wiring.parts.find((p) => p.ref === BREADBOARD)!.params!["columns"]);
      const all: WiringPart[] = [...parts, { ...l.breadboard, ...(own(columns) ? { shape: own(columns)!.shape } : {}) }];
      return { l, all, differs: checkWiring(l.wiring, all) };
    };
    if (text !== undefined && !fresh) {
      try {
        const file = keptOf(text);
        const columns = Math.min(63, Math.max(5, Math.round(Number(file.parts.find((p) => p.ref === BREADBOARD)?.params?.["columns"] ?? 30)) || 30));
        const all: WiringPart[] = [...parts, { ref: BREADBOARD, kind: "breadboard", value: `${columns} columns`, pins: [], connect: board(columns), ...(own(columns) ? { shape: own(columns)!.shape } : {}) }];
        const differs = checkWiring(file, all);
        let mends = false;
        if (differs.length) try { mends = !byRule().differs.length; } catch { /* no layout at all: an update wouldn't help */ }
        return { wiring: renamed(file, all), kept: true, parts: all, notes, ...common, ...(differs.length ? { differs } : {}), ...(mends ? { mends } : {}) };
      } catch (e) {
        notes.push(`The kept ${WIRING_FILE} can't be read, so this one is laid out by rule: ${jsonProblem(e)}`);
      }
    }
    const { l, all, differs } = byRule();
    // Each part is an instance of its library cell.
    for (const p of l.wiring.parts) { const cell = all.find((x) => x.ref === p.ref)?.shape?.cell; if (cell) p.shape = cell; }
    return { wiring: l.wiring, kept: false, parts: all, notes: [...new Set([...notes, ...l.notes])], ...common, ...(differs.length ? { differs } : {}) };
  };
  return {
    "wiring.get": ({ fresh }) => get(fresh === true),
    "wiring.write": ({ wiring, baseHash, why }, { actor }) => {
      if (!file() && !host.make) throw new Error("This cell isn't in the knowledge base yet: save it first");
      const paths = (f: string) => {
        const folder = dirname(f), log = join(folder, WIRING_LOG_FILE);
        notLinked(dirname(folder), folder, f, log);
        return { f, folder, log };
      };
      if (file()) paths(file()!);
      const old = kept(), hash = old === undefined ? undefined : fnv1a64(old);
      // Over what may be someone else's work: only by one who read what is there.
      if (old === undefined && baseHash !== undefined) throw new Error("This cell's kept breadboard was taken away since you read it: read it again, then write");
      if (hash !== baseHash) throw new Error(baseHash === undefined ? "This cell has a kept breadboard already: read it first, then write with the hash it was read at (baseHash)" : "This cell's breadboard was changed since you read it: read it again, then write");
      if (old !== undefined && newer(old)) throw new Error("This cell's breadboard was arranged with a newer Qixi, which this one can't read. Nothing was changed: update Qixi first");
      const by = { by: actor, at: new Date().toISOString(), ...(why?.trim() ? { why: why.trim().slice(0, 1000) } : {}) };
      let was: Wiring | undefined, lost: string | undefined;
      try { was = old === undefined ? undefined : keptOf(old); } catch { lost = old; }
      if (wiring === null && old === undefined) return get(false);
      const w = wiring === null ? undefined : (WiringSchema.parse(upgradeWiring(wiring)) as Wiring);
      if (w) {
        const columns = Math.min(63, Math.max(5, Math.round(Number(w.parts.find((p) => p.ref === BREADBOARD)?.params?.["columns"] ?? 30)) || 30));
        const notes: string[] = [], shapes = libraryShapes(host.kb(), notes);
        const all: WiringPart[] = [...shaped(wiringParts(host.project(), host.netlist()).parts, shapes, notes).parts, { ref: BREADBOARD, kind: "breadboard", pins: [], connect: (columns === 30 ? shapes.get("breadboard")?.connect : undefined) ?? breadboardConnect(columns) }];
        // Both, since either can be the cause: a wire left out leaves another's end alone in its row.
        const differs = checkWiring(w, all), ends = wrongEnds(w, all), first = (xs: string[]) => `${xs.slice(0, 3).join("; ")}${xs.length > 3 ? `; and ${xs.length - 3} more` : ""}`;
        const wrong = [...(differs.length ? [`This isn't the schematic's circuit, so it isn't kept: ${first(differs)}`] : []), ...(ends.length ? [`${differs.length ? "Wires" : "Not kept, some wires"} end where they can't: ${first(ends)}`] : [])];
        if (wrong.length) throw new Error(wrong.join(". "));
      }
      // Only what is kept makes the cell its folder: a refused one leaves nothing behind.
      if (!file()) host.make?.();
      const made = file();
      if (!made) throw new Error("This cell isn't in the knowledge base yet: save it first");
      const { f, folder, log } = paths(made);
      // What was there and can't be read isn't in the log's `was`: its text stays beside it. The log is opened before
      // anything changes: what can't be logged isn't changed.
      if (lost !== undefined) {
        const beside = join(folder, `wiring.unread-${fnv1a64(lost)}.json`);
        notLinked(beside);
        writeFileWhole(beside, lost);
      }
      mkdirSync(folder, { recursive: true });
      const fd = openSync(log, constants.O_WRONLY | constants.O_APPEND | constants.O_CREAT | (constants.O_NOFOLLOW ?? 0), 0o644);
      try {
        if (w) writeFileWhole(f, `${JSON.stringify({ ...w, saved: by }, null, 1)}\n`);
        else rmSync(f, { force: true });
        writeFileSync(fd, `${JSON.stringify({ schemaVersion: 1, ...by, what: w ? "write" : "remove", ...(was ? { was } : {}) } satisfies WiringLogEntry)}\n`);
      } finally {
        closeSync(fd);
      }
      host.changed?.();
      return get(false);
    },
    "wiring.place": ({ place: to, baseHash }, { actor }) => {
      const f = file();
      if (!f) throw new Error("This cell isn't in the knowledge base yet: save it first");
      const at = join(dirname(f), PLACE_FILE);
      notLinked(dirname(dirname(f)), dirname(f), at);
      const old = placeText();
      if (old !== undefined && newer(old, 1)) throw new Error("Where this breadboard stands was said with a newer Qixi, which this one can't read. Nothing was changed: update Qixi first");
      if ((old === undefined ? undefined : fnv1a64(old)) !== baseHash) throw new Error(baseHash === undefined ? "Where this breadboard stands was said already: read it first, then write with the hash it was read at (baseHash)" : "Where this breadboard stands was changed since you read it: read it again, then write");
      let was: BreadboardPlace | undefined, lost: string | undefined;
      try { was = place(old); } catch { lost = old; }
      // What can't be read stays beside the new one, as in wiring.write.
      const aside = () => {
        if (lost === undefined) return;
        const beside = join(dirname(f), `place.unread-${fnv1a64(lost)}.json`);
        notLinked(beside);
        writeFileWhole(beside, lost);
      };
      if (to === null) {
        aside();
        rmSync(at, { force: true });
      }
      else {
        const of = assembly();
        if (!of) throw new Error("This cell has no assembly to stand the breadboard in");
        const parts = wiringParts(host.project(), host.netlist()).parts, taken = new Map<string, string>();
        for (const [ref, instance] of Object.entries(to.parts)) {
          const p = parts.find((x) => x.ref === ref);
          if (p?.kind !== "servo") throw new Error(`${ref.slice(0, 80)} ${p ? "stands on the breadboard: only a servo" : "isn't in the schematic: only a servo of it"} can be one of the assembly's parts`);
          if (taken.has(instance)) throw new Error(`${taken.get(instance)} is that part already: one servo each`);
          taken.set(instance, ref);
          if (was?.parts[ref]?.instance === instance) continue; // said before: it stays, also while that part can't be read
          const s = shapeIn(instance, of);
          if (!withShape(p, new Map([[p.kind, s]])).shape) throw new Error(`${ref} can't be ${s.shape.title}: its cell doesn't say where each of ${ref}'s wires goes (${p.pins.map((q) => q.name || q.number).join(", ")})`);
        }
        const next = PlaceSchema.parse({ schemaVersion: 1, at: to.at, turn: to.turn, parts: Object.fromEntries(Object.entries(to.parts).map(([r, instance]) => [r, { instance }])), saved: { by: actor, at: new Date().toISOString() } });
        mkdirSync(dirname(f), { recursive: true });
        aside();
        writeFileWhole(at, `${JSON.stringify(next, null, 1)}\n`);
      }
      host.changed?.();
      return get(false);
    },
  };
}
