/**
 * A triangle file (STL, OBJ, 3MF) as a body (Niulang 0242): read, its flat areas and round faces found and fitted, in the
 * shape a STEP's reading has. The one way both the server's face fits and the pages' meshes are made, so a face's number
 * means the same on both. Portable; the file isn't loaded with the rest of `@qixi/step` (its own export, `@qixi/step/mesh`).
 */
import { type Inflate, type MeshFormat, meshFormatOf, type MeshUnit, readMeshFile } from "./mesh-read.ts";
import { type MeshBody, meshBody } from "./mesh-regions.ts";

export * from "./mesh-read.ts";
export * from "./mesh-regions.ts";

export interface MeshSource { format: MeshFormat; unit?: MeshUnit }

/**
 * How a triangle file was read, for the mesh kept beside it (`reader` in mesh-file.ts): raise the number when the reading
 * or the face finding changes, and every such mesh is made again. The unit is in it: the same file in inches is another body.
 */
export const meshReader = (s: MeshSource): string => `qixi-mesh 3; ${s.format}; ${s.format === "3mf" ? "own unit" : (s.unit ?? "mm")}`;

export function readMeshBody(bytes: Uint8Array, s: MeshSource, inflate?: Inflate): MeshBody {
  return meshBody(readMeshFile(bytes, s.format, { ...(s.unit ? { unit: s.unit } : {}), ...(inflate ? { inflate } : {}) }));
}

export const isMeshPath = (p: string): boolean => meshFormatOf(p) !== undefined;
