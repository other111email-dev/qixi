/**
 * Session methods for routing on Zhinü's own board (D0236 step 4, D0281–D0285): the Path tool's walkaround
 * preview, the autorouter as a job (Stop through jobs.cancel), its result as a proposal (D0041), and the
 * Specctra DSN/SES hand-off to Freerouting. Lengths in nm (the layout database's unit).
 */
import type { NmPoint, PlannedRoute } from "@zhinu/board";

export interface RouteRulesResult {
  net: string | null;
  layer?: string;
  width: number;
  clearance: number;
  via?: { diameter: number; drill: number };
  /** In words, with where each number came from. */
  text: string;
}

export interface AutorouteSummary {
  /** The proposal holding the new tracks and vias (pending until a person keeps it); absent when nothing was routed. */
  proposal?: string;
  /** Kept as made instead (an agent in Auto, D0407): no proposal waits. */
  kept?: boolean;
  routed: number;
  failed: string[];
  unrouted: number;
  tracks: number;
  vias: number;
  stopped: boolean;
  ms: number;
  /** Our DRC on the board with the proposal applied: errors by check. */
  drc?: { errors: number; unconnected: number; byCheck: Record<string, number> };
  /** Pending route proposals for the same nets this one replaced (D0318); with `stack`, none. */
  replaced?: string[];
  text: string;
}

export interface RouteMethods {
  /** The width, clearance and via a route of this net uses on this layer, from the rules (D0266). */
  "layout.route.rules": { params: { net?: string | null; layer?: string }; result: RouteRulesResult };
  /** Walkaround path for the Path tool (W): from a point to the cursor on one layer, round other nets' copper. Changes nothing. */
  "layout.route.plan": { params: { net: string | null; layer: string; from: NmPoint; to: NmPoint; width?: number }; result: PlannedRoute };
  /**
   * The autorouter (grid maze router, D0282) as a job on the server; the result is one proposal (tracks and
   * vias, kept or dropped as a whole). `unroute`: take these nets' existing tracks and vias off first (in the
   * same proposal). Waits for the job; jobs.cancel stops it (whatever it routed before is still proposed).
   */
  "layout.route.autoroute": { params: { nets?: string[]; unroute?: boolean; rounds?: number; layers?: string[]; pitch?: number; why?: string; /** Keep pending route proposals for the same nets (default: this one replaces them, D0318). */ stack?: boolean; /** Track width (nm) per net, for more current: one wider track (never below the rules'). */ widths?: Record<string, number> }; result: AutorouteSummary };
  /** Write the board as Specctra DSN into the design's exports/layout/ (D0284). */
  "layout.route.exportDsn": { params: { wiring?: boolean }; result: { file: string; warnings: string[]; text: string } };
  /** Read a Specctra session (.ses, Freerouting's result) as a proposal. `path` inside the design's folder, or `text`. */
  "layout.route.importSes": { params: { path?: string; text?: string; unroute?: boolean; why?: string }; result: { proposal?: string; text: string; warnings: string[] } };
  /** Run Freerouting (ZHINU_FREEROUTING: a jar or a launcher) on the board's DSN as a job, its session as a proposal. */
  "layout.route.freeroute": { params: { passes?: number; unroute?: boolean }; result: { proposal?: string; text: string; warnings: string[] } };
}
