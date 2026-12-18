/**
 * Drive limits stored on the joint (Niulang D0119; batch 17 item 2, Ben's scissor test: "drive limits (min/max)
 * given to niulang_drive aren't stored"). One node per joint in the assembly's `views/assembly/assembly.jsonl` (`views/assembly/drives.json` before kbSchemaVersion 7, e18), keyed by
 * `driveKey` (@niulang/core drive.ts). Written through the handlers' `write` (provenance, and undo: D0107, D0117).
 */
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { DRIVE_LIMITS_SCHEMA_VERSION, type DriveLimitsNode } from "@niulang/core";
import { cellFileAt } from "./cell-files.ts";
import { isView3dFile, readNodeMap } from "./view-store.ts";

export const drivesPath = (root: string, dir: string) => cellFileAt(root, dir, "drives.json");

/** The stored limits of an assembly's joints, by key. */
export function readDriveLimits(root: string, dir: string): Record<string, { min: number; max: number }> {
  const abs = join(root, drivesPath(root, dir));
  if (!existsSync(abs)) return {};
  try {
    const raw = readNodeMap(root, drivesPath(root, dir)) as Record<string, Partial<DriveLimitsNode>>;
    const out: Record<string, { min: number; max: number }> = {};
    for (const n of Object.values(raw)) if (n?.kind === "drive-limits" && typeof n.joint === "string" && Number.isFinite(n.min) && Number.isFinite(n.max) && n.min! < n.max!) out[n.joint] = { min: n.min!, max: n.max! };
    return out;
  } catch {
    return {};
  }
}

const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "x";

/** Store one joint's limits (missing ends kept from what is stored, else `fallback`). Returns what is stored now. */
export async function storeDriveLimits(
  ctx: { root: string; write(path: string, node: Record<string, unknown>, by: string): Promise<unknown>; touch(rel: string): void },
  dir: string, item: string, joint: string, given: { min?: number; max?: number }, fallback: { min: number; max: number }, by: string,
): Promise<{ min: number; max: number }> {
  const was = readDriveLimits(ctx.root, dir)[joint] ?? fallback;
  const min = given.min ?? was.min, max = given.max ?? was.max;
  if (!Number.isFinite(min) || !Number.isFinite(max) || min >= max) throw new Error(`drive limits need min below max (got ${min} to ${max})`);
  const path = drivesPath(ctx.root, dir);
  const abs = join(ctx.root, path);
  if (!existsSync(abs) && !isView3dFile(path)) {
    ctx.touch(path);
    mkdirSync(join(abs, ".."), { recursive: true });
    writeFileSync(abs, "{}\n");
  }
  const node: DriveLimitsNode & { about: { item: string }[] } = { id: `drive-${slug(item)}-${slug(joint)}`, kind: "drive-limits", schemaVersion: DRIVE_LIMITS_SCHEMA_VERSION, joint, min, max, about: [{ item }] };
  await ctx.write(path, node as unknown as Record<string, unknown>, by);
  return { min, max };
}
