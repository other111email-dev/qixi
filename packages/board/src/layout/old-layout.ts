/**
 * Reading a layout someone saved with an older Zhinü (layout.json, or one file of the whole layout): `migrateLayout`, and
 * the footprints flipped before schema 10 put right (`repairFlips`), with what to tell the person. A layout.jsonl is
 * put together from its lines instead; the host asks `repairFlips` itself, with originals it can look up.
 *
 * Portable (D0019).
 */
import { type FlipsRepaired, repairFlips } from "./flip.ts";
import { type Cell, migrateLayout } from "./model.ts";

/** The first schema whose flipped footprints are right. */
export const FLIPS_RIGHT_SINCE = 10;

export function readOldLayout(raw: unknown, originals: readonly Cell[] = []): FlipsRepaired {
  const db = migrateLayout(raw), v = Number((raw as { layoutSchemaVersion?: unknown }).layoutSchemaVersion);
  return v < FLIPS_RIGHT_SINCE ? repairFlips(db, originals) : { db, said: [], copper: false };
}
