/**
 * A placed library part's own 3D shape (Q0593): the STEP its cell keeps (`views.model3d.stored`: drawn in Niulang, or the
 * maker's), in the version the design has, and where it sits on the part's footprint (core cell-shape.ts). One answer for
 * the board's 3D view, the KiCad and STEP exports and Niulang's assemblies.
 *
 * - **Where it sits:** the placement somebody set, kept in the record beside the shape (`Model3dRecord.placement`, for the
 *   footprint its `check` names); else as drawn or fitted to the pads, worked out from the shape's mesh.
 * - **A shape Qixi's generators drew** (0550) was made from one footprint and is only that footprint's.
 * - **Fast:** the mesh is the one the 3D view draws (step-mesh.ts: made once in the mesh thread, kept by content); what it
 *   gave on a footprint is kept in memory by the STEP's hash and the pads.
 */
import { createHash } from "node:crypto";
import { accessSync, closeSync, constants, existsSync, openSync, readFileSync, readSync, statSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { SHAPE_AS_DRAWN, type Footprint, type Model3dMesh, Model3dRecord, plainRelativePath, type ShapeFit, shapeFitText, shapeOnFootprint } from "@zhinu/core";
import { cellNameOf } from "@zhinu/kb";
import { isInside } from "@zhinu/kb-host";
import { decodeStepMesh } from "@qixi/step";
import { ensureStepMesh, stepFileHash } from "./step-mesh.ts";

export interface PartShape {
  /** The STEP, from the knowledge base's folder. */
  path: string;
  /** Its hash: another shape at the same path has another. */
  hash: string;
  /** The generator that drew it (0550), or "own". */
  model: string;
  fit: ShapeFit;
  /** What it is and how it lies, in words. */
  line: string;
}
/** The shape, or why the part hasn't one that can be shown (`why` empty: its cell keeps none). */
export type PartShapeAnswer = { shape: PartShape } | { why?: string };

/**
 * The record of a cell's STEP: `model3d-source.json` is the one brought in's (Niulang 0229); the STEP Niulang saved
 * (`<cell>-3d.step`) has one of its own, as a maker's record stays when Niulang's shape takes its place (Niulang 0236).
 */
export const niulangsOwn = (step: string): boolean => basename(step) === `${cellNameOf(basename(dirname(dirname(dirname(dirname(step))))))}-3d.step`;
export const shapeRecordFile = (step: string): string => join(dirname(dirname(step)), niulangsOwn(step) ? "model3d-own.json" : "model3d-source.json").replaceAll("\\", "/");

/** The record beside a cell's STEP, when it is that file's (a kept version's names the library's folder). */
export function shapeRecord(ws: string, step: string): Model3dRecord | undefined {
  try {
    const r = Model3dRecord.parse(JSON.parse(readFileSync(join(ws, shapeRecordFile(step)), "utf8")));
    return basename(r.file) === basename(step) ? r : undefined;
  } catch {
    return undefined;
  }
}

const sha = (s: string) => createHash("sha256").update(s).digest("hex").slice(0, 16);
/** The first 2 KB of a file, where a STEP file says what made it. */
function beginning(file: string): string {
  const fd = openSync(file, "r");
  try {
    const b = Buffer.alloc(2048);
    return b.subarray(0, readSync(fd, b, 0, b.length, 0)).toString("latin1");
  } finally {
    closeSync(fd);
  }
}

/** A STEP's meshes, through the mesh thread; read here when mesh making is off. */
export async function meshesOf(ws: string, file: string): Promise<Model3dMesh[]> {
  let meshes, beside = true;
  try {
    accessSync(dirname(file), constants.W_OK);
  } catch {
    beside = false; // a knowledge base that can only be read: its meshes go to the cache folder
  }
  try {
    meshes = decodeStepMesh(new Uint8Array(readFileSync((await ensureStepMesh(file, beside ? { kbRoot: ws } : {})).file))).result.meshes;
  } catch (e) {
    if (process.env.QIXI_STEP_MESHES !== "0") throw e;
    meshes = (await (await import("@qixi/step")).readStep(new Uint8Array(readFileSync(file)))).meshes;
  }
  return meshes.map((m) => ({ positions: m.attributes.position.array, index: m.index.array }));
}

const KEPT = 1024;
const fits = new Map<string, Promise<ShapeFit | undefined>>();
/** STEPs that couldn't be read, by hash: not tried again for a while, or every view that asks would start it again. */
const failed = new Map<string, { why: string; until: number }>();
const TRY_AGAIN = 5 * 60_000;
/** Where a STEP sits on a footprint, kept by both contents. */
function fitOf(ws: string, file: string, hash: string, fp: Footprint, placement: ShapeFit["placement"] | undefined): Promise<ShapeFit | undefined> {
  const key = `${hash} ${sha(JSON.stringify([fp.pads, placement ?? null]))}`;
  const not = failed.get(hash);
  if (not && not.until > Date.now()) return Promise.reject(new Error(not.why));
  let p = fits.get(key);
  if (!p) {
    p = meshesOf(ws, file).then((m) => shapeOnFootprint(m, fp, placement));
    p.catch((e: Error) => {
      fits.delete(key);
      failed.set(hash, { why: e.message, until: Date.now() + TRY_AGAIN });
    });
  } else fits.delete(key); // most recently used last
  fits.set(key, p);
  if (fits.size > KEPT) fits.delete(fits.keys().next().value!);
  return p;
}

/** The shape at `path` (a cell's stored STEP, from the knowledge base's folder) on a footprint. */
export async function shapeOn(ws: string, path: string | undefined, libId: string, fp: Footprint | undefined): Promise<PartShapeAnswer> {
  const file = path && join(ws, path);
  if (!file) return {};
  if (!plainRelativePath(path) || !isInside(file, ws)) return { why: `its 3D file ${path} is outside the knowledge base` };
  if (!existsSync(file) || !statSync(file).isFile()) return { why: `its 3D file ${path} is missing` };
  const record = shapeRecord(ws, path);
  // A placement holds for the footprint it was set on; on another one the pads decide.
  const set = record?.placement && (!record.check || record.check.footprint === libId) ? record.placement : undefined;
  const drawn = /'(zhinu-[a-z-]+) v\d+ for ([^',]+)/.exec(beginning(file));
  if (drawn && drawn[2] !== libId && !set) return { why: `its 3D shape was drawn for the footprint ${drawn[2]}` };
  if (record?.status === "rejected") return { why: `its 3D shape was rejected: ${record.note ?? "no reason kept"}` };
  const hash = stepFileHash(file);
  const say = (fit: ShapeFit): PartShapeAnswer => ({ shape: { path, hash, model: drawn?.[1] ?? "own", fit, line: `the part's own, from its library; ${shapeFitText(fit)}` } });
  // Made from this footprint: nothing to work out.
  if (drawn && !set) return say({ placement: SHAPE_AS_DRAWN, how: "as-drawn", pads: { on: 0, total: 0 }, alike: 0 });
  if (!fp) return { why: `its footprint ${libId} isn't here, so its 3D shape can't be put on it` };
  try {
    const fit = await fitOf(ws, file, hash, fp, set);
    return fit ? say(fit) : { why: `its 3D shape doesn't meet the pads of ${libId} however it is turned: set how it lies in its library's 3D view` };
  } catch (e) {
    return { why: `its 3D shape can't be read: ${(e as Error).message}` };
  }
}
