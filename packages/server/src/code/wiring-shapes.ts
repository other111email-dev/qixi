/**
 * Library shapes for the wired-up view (batch 45 N): a cell in the knowledge base's `libraries/` with a
 * `views/3d/connect.json` says where its wires and legs go, what moves and what lights. Chosen by folder name for each
 * kind of part (prototype: a part's own cell isn't asked yet); a kind without one keeps its stand-in.
 */
import { existsSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { type Connect, CONNECT_FILE, PLUGGED_BOARDS, type PluggedBoardId, type WiringKind, type WiringPart } from "@zhinu/core";
import { cellNameOf } from "@zhinu/kb";
import { z } from "zod";
import { notLinked, readPlain } from "./programs.ts";
import { boardConnect, shapePoints } from "./wiring.ts";

const FILE_MAX = 1024 * 1024;
const num = z.number().finite();
const V3 = z.tuple([num, num, num]);
const Body = z.string().min(1).max(200);
const ConnectSchema = z.object({
  schemaVersion: z.literal(1),
  points: z.record(z.string().max(40), z.object({ at: V3, out: V3 })),
  moving: z.array(z.object({ body: Body, kind: z.enum(["turn", "slide"]), origin: V3, axis: V3, from: num, to: num, source: z.string().max(300).optional() })).max(20).optional(),
  light: z.object({ body: Body, colour: z.string().regex(/^#[0-9a-fA-F]{6}$/) }).optional(),
});

/** A kind of part, or which board it is. */
export type ShapeKey = WiringKind | PluggedBoardId;
const FOLDER: Partial<Record<ShapeKey, RegExp>> = {
  ...Object.fromEntries(Object.values(PLUGGED_BOARDS).map((b) => [b.id, new RegExp(`^${b.cell}$`, "i")])),
  board: /^Uno-R3-board$/i,
  breadboard: /^Breadboard$/i,
  led: /^LED-5mm$/i,
  pot: /^Pot-9mm$/i,
  button: /^Button-6mm$/i,
  resistor: /^Resistor-axial$/i,
  capacitor: /^Capacitor-radial-6mm$/i,
  servo: /^Servo-standard$/i,
  buzzer: /^Buzzer-12mm$/i,
};

export interface LibraryShape { connect: Connect; shape: NonNullable<WiringPart["shape"]> }

/** What is wrong with a file someone else may have written, without a word of its text. */
export function jsonProblem(e: unknown): string {
  if (e instanceof SyntaxError) return "it isn't valid JSON";
  if (e instanceof z.ZodError) return `${e.issues[0]?.path.map(String).join(".").slice(0, 80) || "its content"} isn't as it should be`;
  return (e as Error).message.slice(0, 200);
}

const folders = (dir: string) => (existsSync(dir) ? readdirSync(dir, { withFileTypes: true }).filter((e) => e.isDirectory()).map((e) => e.name).sort() : []);

/** One cell's shape, by its folder from the knowledge base's top; undefined: it has no connect.json. */
export function cellShape(kb: string, folder: string, title: string): LibraryShape | undefined {
  const rel = `${folder}/views/3d`, at = join(kb, folder);
  if (!existsSync(join(kb, rel, CONNECT_FILE))) return undefined;
  const text = readPlain(at, ["views", "3d"], CONNECT_FILE, FILE_MAX);
  if (text === undefined) return undefined;
  const connect = ConnectSchema.parse(JSON.parse(text)) as Connect;
  notLinked(join(kb, rel, "derived"));
  const steps = existsSync(join(kb, rel, "derived")) ? readdirSync(join(kb, rel, "derived"), { withFileTypes: true }).filter((f) => f.isFile() && /\.step$/i.test(f.name)).map((f) => f.name).sort() : [];
  const id = /^id:\s*["']?([\w.-]{1,200})/m.exec(readPlain(at, [], "README.md", FILE_MAX) ?? "")?.[1];
  // Without STEP files (a library as committed has none), Niulang builds them from the features when it reads the cell.
  if (!id) throw new Error("its README names no id");
  return { connect, shape: { title, files: steps.map((s) => `${rel}/derived/${s}`), cell: id } };
}

/** The first library cell with a shape for each kind; one that can't be read is said in `notes` and left out. */
export function libraryShapes(kb: string | undefined, notes: string[]): Map<ShapeKey, LibraryShape> {
  const out = new Map<ShapeKey, LibraryShape>();
  if (!kb) return out;
  for (const lib of folders(join(kb, "libraries"))) for (const cell of folders(join(kb, "libraries", lib))) {
    const kind = (Object.keys(FOLDER) as ShapeKey[]).find((k) => FOLDER[k]!.test(cellNameOf(cell)));
    if (!kind || out.has(kind)) continue;
    try {
      const s = cellShape(kb, `libraries/${lib}/${cell}`, cellNameOf(cell));
      if (s) out.set(kind, s);
    } catch (e) {
      notes.push(`${cellNameOf(cell)} in the library can't be used, so a plain shape is drawn: ${jsonProblem(e)}`);
    }
  }
  return out;
}

/** The same part with its library shape, when every pin has a place of its own on it; its pins' points are then the shape's. */
export function withShape(p: WiringPart, shapes: ReadonlyMap<ShapeKey, LibraryShape>): WiringPart {
  const key: ShapeKey = p.kind === "board" && p.board !== undefined && p.board !== "uno" ? p.board : p.kind, s = shapes.get(key);
  // The library's capacitor is an electrolytic.
  if (!s || (p.kind === "capacitor" && !p.polar)) return p;
  const points = shapePoints(p, s.connect);
  if (!points) return p;
  // A board on pins stands where core's table (boards.ts) has them, which also says what it covers.
  if (key !== p.kind && Object.entries(boardConnect(p.board!).points).some(([n, q]) => !s.connect.points[n] || q.at.some((v, i) => Math.abs(v - s.connect.points[n]!.at[i]!) > 0.1))) return p;
  return { ...p, connect: s.connect, shape: s.shape, pins: p.pins.map((q, i) => ({ ...q, point: points[i]! })) };
}
