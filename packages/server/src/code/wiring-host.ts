/** The wired-up view's methods (`wiring.*`, batch 45 N): the cell's `views/breadboard/wiring.json`, else one made by rule. */
import { closeSync, constants, mkdirSync, openSync, rmSync, writeFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { Actor, type CodeMethods, fnv1a64, type NetlistResult, type Project, type Wiring, WIRING_FILE, WIRING_LOG_FILE, type WiringLogEntry, type WiringPart, type WiringView, upgradeWiring, wiringOnly } from "@zhinu/core";
import { BREADBOARD_VIEW } from "@zhinu/kb";
import { z } from "zod";
import { notLinked, readPlain, writeFileWhole } from "./programs.ts";
import { BREADBOARD, breadboardConnect, checkWiring, layOut, renamed, wiringParts } from "./wiring.ts";
import { jsonProblem, libraryShapes, withShape } from "./wiring-shapes.ts";

const WIRING_MAX = 1024 * 1024;
const num = z.number().finite();
const End = z.object({ ref: z.string().max(80), point: z.string().max(40) });
const WiringSchema = z.object({
  schemaVersion: z.literal(2),
  parts: z.array(z.object({ ref: z.string().max(80), shape: z.string().max(200).optional(), params: z.record(z.string(), z.union([z.number(), z.string().max(200)])).optional(), at: z.tuple([num, num, num]), turn: num })).max(500),
  wires: z.array(z.object({ net: z.string().max(400), colour: z.string().regex(/^#[0-9a-fA-F]{6}$/), from: End, to: End })).max(2000),
});
const KeptSchema = WiringSchema.extend({ saved: z.object({ by: Actor, at: z.string().max(40), why: z.string().max(1000).optional() }).optional().catch(undefined) });

/** Written by a newer Qixi: its version is one this one can't read, so nothing here may take its place. */
function newer(text: string): boolean {
  try {
    const v = (JSON.parse(text) as { schemaVersion?: unknown } | null)?.schemaVersion;
    return typeof v === "number" && v > 2;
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
  /** The knowledge base's folder, for its libraries' shapes. */
  kb: () => string | undefined;
  /** The open cell's kept breadboard is another one now. */
  changed?: () => void;
}

type Handlers = { [M in "wiring.get" | "wiring.write"]: (params: CodeMethods[M]["params"], client: { actor: Actor }) => CodeMethods[M]["result"] };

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
  const get = (fresh: boolean): WiringView => {
    const found = wiringParts(host.project(), host.netlist()), notes = found.notes;
    const shapes = libraryShapes(host.kb(), notes), parts = found.parts.map((p) => withShape(p, shapes));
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
    const common = { ...(found.left.length ? { left: found.left } : {}), ...(found.danger.length ? { danger: found.danger } : {}), ...(Object.keys(found.volts).length ? { volts: found.volts } : {}), ...(text !== undefined ? { hash: fnv1a64(text) } : {}), ...(noRun ? { noRun } : {}) };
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
      const f = file();
      if (!f) throw new Error("This cell isn't in the knowledge base yet: save it first");
      const folder = dirname(f), log = join(folder, WIRING_LOG_FILE);
      notLinked(dirname(folder), folder, f, log);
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
        const all: WiringPart[] = [...wiringParts(host.project(), host.netlist()).parts.map((p) => withShape(p, shapes)), { ref: BREADBOARD, kind: "breadboard", pins: [], connect: (columns === 30 ? shapes.get("breadboard")?.connect : undefined) ?? breadboardConnect(columns) }];
        const differs = checkWiring(w, all);
        if (differs.length) throw new Error(`This isn't the schematic's circuit, so it isn't kept: ${differs.slice(0, 3).join("; ")}${differs.length > 3 ? `; and ${differs.length - 3} more` : ""}`);
      }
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
  };
}
