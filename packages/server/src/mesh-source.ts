/**
 * Triangle files (STL, OBJ, 3MF) as bodies on this machine (Niulang 0242): how a file is to be read (its format from its
 * name, an STL's or OBJ's unit from the body record beside it, `<file>.json` `mesh.unit`, which the import wrote) and
 * Node's own inflate for a 3MF's zip. The reading is `@qixi/step/mesh`.
 */
import { readFileSync } from "node:fs";
import { inflateRawSync } from "node:zlib";
import { type Inflate, type MeshBody, meshFormatOf, type MeshSource, readMeshBody } from "@qixi/step/mesh";

/** The reader itself, for hosts that take it from here (Niulang's knowledge base host has no dependency of its own on it). */
export * from "@qixi/step/mesh";
export * from "@qixi/step/mesh-exact";
export { meshSizeInThread, readMeshInThread } from "./mesh-thread.ts";

/** zlib stops with an error as soon as there would be more than `max` bytes. */
export const inflate: Inflate = (data, max) => new Uint8Array(inflateRawSync(data, { maxOutputLength: max }));

/** How a triangle file is read; undefined for any other file. Without a record an STL's or OBJ's numbers are millimetres. */
export function meshSourceOf(abs: string): MeshSource | undefined {
  const format = meshFormatOf(abs);
  if (!format) return undefined;
  if (format === "3mf") return { format };
  try {
    const m = (JSON.parse(readFileSync(`${abs}.json`, "utf8")) as { mesh?: { unit?: unknown } }).mesh;
    return { format, unit: m?.unit === "inch" ? "inch" : "mm" };
  } catch {
    return { format, unit: "mm" };
  }
}

export const readMeshSource = (bytes: Uint8Array, s: MeshSource): MeshBody => readMeshBody(bytes, s, inflate);
