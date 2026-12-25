/** The wired-up view's methods (`wiring.*`, batch 45 N): the cell's `views/breadboard/wiring.json`, else one made by rule. */
import { rmSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { type CodeMethods, type NetlistResult, type Project, type Wiring, WIRING_FILE, type WiringPart, type WiringView } from "@zhinu/core";
import { BREADBOARD_VIEW } from "@zhinu/kb";
import { z } from "zod";
import { notLinked, readPlain, writeFileWhole } from "./programs.ts";
import { BREADBOARD, breadboardConnect, checkWiring, layOut, pointFor, wiringParts } from "./wiring.ts";
import { jsonProblem, libraryShapes, withShape } from "./wiring-shapes.ts";

const WIRING_MAX = 1024 * 1024;
const num = z.number().finite();
const End = z.object({ ref: z.string().max(80), point: z.string().max(40) });
const WiringSchema = z.object({
  schemaVersion: z.literal(1),
  parts: z.array(z.object({ ref: z.string().max(80), shape: z.string().max(200).optional(), params: z.record(z.string(), z.union([z.number(), z.string().max(200)])).optional(), at: z.tuple([num, num, num]), turn: num })).max(500),
  wires: z.array(z.object({ net: z.string().max(400), colour: z.string().regex(/^#[0-9a-fA-F]{6}$/), from: End, to: End })).max(2000),
});

export interface WiringHost {
  project: () => Project;
  netlist: () => NetlistResult;
  /** The open cell's schematic folder in the knowledge base, when it has one. */
  dir: () => string | undefined;
  /** The knowledge base's folder, for its libraries' shapes. */
  kb: () => string | undefined;
}

type Handlers = { [M in "wiring.get" | "wiring.write"]: (params: CodeMethods[M]["params"]) => CodeMethods[M]["result"] };

export function wiringHandlers(host: WiringHost): Handlers {
  const file = () => {
    const d = host.dir();
    return d && basename(d) === "schematic" && basename(dirname(d)) === "views" ? join(dirname(d), BREADBOARD_VIEW, WIRING_FILE) : undefined;
  };
  const get = (fresh: boolean): WiringView => {
    const found = wiringParts(host.project(), host.netlist()), notes = found.notes;
    const shapes = libraryShapes(host.kb(), notes), parts = found.parts.map((p) => withShape(p, shapes, pointFor));
    // The library's breadboard has 30 columns; a longer one is a stand-in.
    const lib = shapes.get("breadboard"), own = (columns: number) => (columns === 30 ? lib : undefined);
    const board = (columns: number) => own(columns)?.connect ?? breadboardConnect(columns);
    const f = file();
    let text: string | undefined;
    try {
      // From the cell's folder down: its views, breadboard and the file itself, none of them a link.
      if (!fresh && f) text = readPlain(dirname(dirname(dirname(f))), ["views", BREADBOARD_VIEW], WIRING_FILE, WIRING_MAX);
    } catch (e) {
      notes.push(`The kept ${WIRING_FILE} isn't used, so this one is laid out by rule: ${(e as Error).message}`);
    }
    if (text !== undefined) {
      try {
        const wiring = WiringSchema.parse(JSON.parse(text)) as Wiring;
        const columns = Math.min(63, Math.max(5, Math.round(Number(wiring.parts.find((p) => p.ref === BREADBOARD)?.params?.["columns"] ?? 30)) || 30));
        const all: WiringPart[] = [...parts, { ref: BREADBOARD, kind: "breadboard", value: `${columns} columns`, pins: [], connect: board(columns), ...(own(columns) ? { shape: own(columns)!.shape } : {}) }];
        const differs = checkWiring(wiring, all);
        return { wiring, kept: true, parts: all, notes, ...(differs.length ? { differs } : {}) };
      } catch (e) {
        notes.push(`The kept ${WIRING_FILE} can't be read, so this one is laid out by rule: ${jsonProblem(e)}`);
      }
    }
    const l = layOut(parts, board), columns = Number(l.wiring.parts.find((p) => p.ref === BREADBOARD)!.params!["columns"]);
    const all = [...parts, { ...l.breadboard, ...(own(columns) ? { shape: own(columns)!.shape } : {}) }];
    // Each part is an instance of its library cell.
    for (const p of l.wiring.parts) { const cell = all.find((x) => x.ref === p.ref)?.shape?.cell; if (cell) p.shape = cell; }
    return { wiring: l.wiring, kept: false, parts: all, notes: [...new Set([...notes, ...l.notes, ...checkWiring(l.wiring, all)])] };
  };
  return {
    "wiring.get": ({ fresh }) => get(fresh === true),
    "wiring.write": ({ wiring }) => {
      const f = file();
      if (!f) throw new Error("This cell isn't in the knowledge base yet: save it first");
      notLinked(dirname(dirname(f)), dirname(f), f);
      if (wiring === null) rmSync(f, { force: true });
      else {
        const w = WiringSchema.parse(wiring);
        writeFileWhole(f, `${JSON.stringify(w, null, 1)}\n`);
      }
      return get(false);
    },
  };
}
