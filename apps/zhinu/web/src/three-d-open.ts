/**
 * How the rest of the page opens a 3D window (Niulang's, batch 50 item 3, Qixi Q0089, Q0090).
 *
 * STAND-IN: the window itself comes with session E's branch, whose version of this file has the same names and replaces
 * this one whole. Until then the same call opens Niulang's own page, as before.
 */

/** The add-on that brings the window: off, there is none. */
export const THREE_D_ADDON = "niulang";

export interface ThreeDRequest {
  /** The cell to show. None: the 3D window that follows the open cell. */
  cell?: string | undefined;
  /** One more window, empty, its title the search (as the Schematic and Layout buttons). */
  another?: boolean;
  /** Show the cell's breadboard. */
  view?: "breadboard";
}

export function openThreeD(req: ThreeDRequest = {}): void {
  const at = req.cell ? `?item=${encodeURIComponent(req.cell)}${req.view ? `&view=${req.view}` : ""}` : "";
  window.open(`${location.origin}/niulang/${at}`, "qixi-niulang");
}

/** The 3D windows, up to four (Niulang 0221). */
export const THREE_D_IDS = ["view", "view:1", "view:2", "view:3"] as const;
export const isThreeD = (id: string | undefined | null): boolean => !!id && (THREE_D_IDS as readonly string[]).includes(id);
