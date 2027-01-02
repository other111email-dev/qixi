/**
 * Example circuits and block diagrams of a part (Qixi Q0596, a trial: the folder and these words aren't part of the
 * format yet). Each is a cell of its own, drawn by us; its README says what it is:
 *
 *   shows: [<cell id>, …]        the parts it is about
 *   drawing: application         or block-diagram
 *   from: { source, page, figure }   of the first part's datasheet
 *   simulated: …                 what came out, in one sentence; without it the page says that it wasn't
 *
 * A block of a diagram may name what it stands for, in the field `Shows` of its symbol: `<cell id>/datasheet#<place>`.
 */
export const CIRCUIT_DRAWINGS = ["application", "block-diagram"] as const;
export type CircuitDrawing = (typeof CIRCUIT_DRAWINGS)[number];
/** The symbol field of a block that leads to a place in the datasheet. */
export const SHOWS_FIELD = "Shows";

export interface PartCircuit {
  /** Its cell id and folder. */
  cell: string;
  dir: string;
  title: string;
  drawing: CircuitDrawing;
  about?: string;
  simulated?: string;
  /** Where it was drawn from, as a datasheet record's `from`. */
  from?: Record<string, unknown>;
  /** The sheet as SVG, for a light and a dark window. */
  picture?: { light: string; dark: string };
}

/** What a cell's README says of the circuit it is; undefined when it isn't one about this part. */
export function partCircuit(readme: Record<string, unknown>, part: string, dir: string): Omit<PartCircuit, "picture"> | undefined {
  const str = (v: unknown) => (typeof v === "string" && v.trim() ? v.trim() : undefined);
  const shows = Array.isArray(readme.shows) ? readme.shows.map(String) : [], drawing = CIRCUIT_DRAWINGS.find((d) => d === readme.drawing), cell = str(readme.id);
  if (!drawing || !cell || !shows.includes(part)) return undefined;
  const from = readme.from && typeof readme.from === "object" && !Array.isArray(readme.from) ? (readme.from as Record<string, unknown>) : undefined;
  const about = str(readme.description), simulated = str(readme.simulated);
  return { cell, dir, title: str(readme.title) ?? cell, drawing, ...(about ? { about } : {}), ...(simulated ? { simulated } : {}), ...(from ? { from } : {}) };
}

/** Where a block's `Shows` leads: the part's id and a place on its datasheet's page. */
export function showsTarget(field: string | undefined): { cell: string; page: string } | undefined {
  const m = /^([^/\s]+)\/(datasheet(?:#\S+)?)$/.exec(field?.trim() ?? "");
  return m ? { cell: m[1]!, page: m[2]! } : undefined;
}
