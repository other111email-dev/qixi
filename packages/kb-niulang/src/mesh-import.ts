/**
 * An STL, OBJ or 3MF coming in as a body (Niulang 0242): read whole in the reader's thread before anything is written, so
 * a broken or crafted file is refused in words and leaves nothing behind; and what the import says about it.
 */
import { type MeshAbout, meshSizeWords, type Vec3 } from "@niulang/core";
import { facesFound, MESH_LIMITS, meshSizeInThread, MESH_UNIT_MM, type MeshBody, type MeshFormat, type MeshSource, type MeshUnit } from "@zhinu/server/mesh-source";
import { type ReadStep, readMeshBytes } from "./step.ts";

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** Why a mesh doesn't close, in words. */
export function openWords(a: MeshBody["about"] | undefined): string {
  const w = [a?.openSides ? plural(a.openSides, "open edge") : "", a?.badSides ? `${plural(a.badSides, "edge")} where triangles don't fit together` : ""].filter(Boolean);
  return w.join(", ") || "it has gaps";
}

const sizeOf = (r: ReadStep): Vec3 => { const [lo, hi] = r.about!.bbox; return [hi[0] - lo[0], hi[1] - lo[1], hi[2] - lo[2]]; };

export async function meshToImport(bytes: Uint8Array, format: MeshFormat, unit: MeshUnit | undefined, file: string): Promise<{ source: MeshSource; about: MeshAbout }> {
  const name = file.replace(/^.*[\\/]/, "") || "the file";
  const F = format.toUpperCase();
  if (unit !== undefined && !Object.hasOwn(MESH_UNIT_MM, unit)) throw new Error(`the unit is mm or inch, not ${JSON.stringify(unit)}`);
  if (format === "3mf" && unit) throw new Error(`${name} is a 3MF, which says its own unit: leave the unit out`);
  if (bytes.length > MESH_LIMITS.fileBytes) throw new Error(`${name} is ${Math.round(bytes.length / 1024 / 1024)} MB; the most Niulang takes is ${MESH_LIMITS.fileBytes / 1024 / 1024} MB`);
  const told = async <T>(reading: Promise<T>): Promise<T> => {
    try {
      return await reading;
    } catch (e) {
      throw new Error(`${name} can't be imported. ${(e as Error).message}`);
    }
  };
  if (format !== "3mf" && !unit) {
    const { min, max } = await told(meshSizeInThread(bytes, { format, unit: "mm" })), s = max.map((x, k) => x - min[k]!);
    throw new Error(`${name}: ${format === "stl" ? "an STL" : "an OBJ"} doesn't say its unit. In mm the part is ${meshSizeWords(s)}; in inches it is ${meshSizeWords(s.map((x) => x * 25.4))}. Say which: unit mm or inch`);
  }
  const source: MeshSource = { format, ...(unit ? { unit } : {}) };
  const r = await told(readMeshBytes(bytes, source));
  const a = r.about!, f = facesFound(r as unknown as Pick<MeshBody, "meshes">), size = sizeOf(r);
  const found = [f.flat ? plural(f.flat, "flat area") : "", f.round ? plural(f.round, "round face") : ""].filter(Boolean).join(" and ");
  const text = `${F}, ${meshSizeWords(size)}${unit === "inch" ? " (read as inches)" : ""}, ${a.triangles} triangles. ${found ? `Found ${found} to name, sketch on, mate and measure.` : "No flat area or round face was found on it."}${a.closed ? "" : ` The mesh isn't closed (${openWords(a)}): it has no volume or mass, and the clash check finds only surfaces that cross.`}${a.noise !== undefined ? ` Its surface is rough or curved: points lie about ${+a.noise.toPrecision(2)} mm off smooth.` : ""}`;
  return { source, about: { size, triangles: a.triangles, flat: f.flat, round: f.round, closed: a.closed, text } };
}
