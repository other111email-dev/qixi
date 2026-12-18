/**
 * What a person recorded about the interconnect table (D0126): which rows they
 * verified (D0016). The table
 * itself is never stored: it is derived from the system netlist.
 */
import { z } from "zod";

export const RowCheck = z.object({
  level: z.enum(["verified", "disputed"]),
  by: z.string(),
  kind: z.enum(["human", "agent"]),
  at: z.string(),
  note: z.string().optional(),
  /** Hash of the row's content when it was checked; a different hash means the row changed since. */
  hash: z.string(),
  /** Earlier checks of this row, oldest first (append-only). */
  history: z.array(z.object({ level: z.enum(["verified", "disputed", "cleared"]), by: z.string(), at: z.string(), note: z.string().optional() })).default([]),
});
export type RowCheck = z.infer<typeof RowCheck>;

export const Interconnect = z.object({
  /** Row checks by row key (connection key, or connection key + "#" + near pin). */
  checks: z.record(z.string(), RowCheck).default({}),
});
export type Interconnect = z.infer<typeof Interconnect>;
