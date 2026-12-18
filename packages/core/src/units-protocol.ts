/**
 * Session methods for board and assembly records (D0115), merged into
 * protocol.ts `Methods`. The server reads and writes `units/` in the
 * workspace through the knowledge base engine.
 */
import type { AsBuiltMark, AsBuiltNets, ScanResolution, SerialConfig } from "./asbuilt.ts";
import type { TraceResult } from "./trace.ts";
import type { UnitEvent, UnitEventInput, UnitQuery, UnitRecord, UnitStatus, UnitTree, UnitType } from "./units.ts";

export interface UnitSummary {
  serial: string;
  type: UnitType;
  title: string;
  item?: string;
  design?: string;
  revision?: string;
  status?: UnitStatus;
  installedIn?: { parent: string; slot: string };
  /** Rework in effect. */
  rework: number;
  events: number;
}

export interface UnitDetail {
  record: UnitRecord;
  status?: UnitStatus;
  installedIn?: { parent: string; slot: string };
  tree: UnitTree;
  timeline: UnitEvent[];
  asBuilt: UnitEvent[];
  /** Slots of its design (the system's blocks), with what is in each. */
  slots: { slot: string; item: string; name?: string; occupant?: string }[];
  text: string;
}

export interface UnitsMethods {
  "units.list": { params: { query?: UnitQuery }; result: UnitSummary[] };
  "units.get": { params: { serial: string }; result: UnitDetail };
  /** A new record. `serial` given, or the next free one with `prefix`; `item` defaults to the open design. */
  "units.create": { params: { serial?: string; prefix?: string; type: UnitType; item?: string; revision?: string; /** Its cell's table row (Q0007); required when the cell has a table. */ row?: string; title?: string; notes?: string; dut?: UnitRecord["dut"] }; result: { serial: string; message: string } };
  /** Log an event on a unit (install/remove: use units.install / units.remove, which check the slot). */
  "units.log": { params: { serial: string; event: UnitEventInput }; result: { id: string; message: string } };
  /** Put a unit into a slot of another (a block of the parent's system design, or a part ref); `move` takes it out of where it is first. */
  "units.install": { params: { parent: string; slot: string; child: string; move?: boolean; text?: string }; result: { message: string } };
  "units.remove": { params: { parent: string; slot: string; reason?: string }; result: { child: string; message: string } };
  /**
   * The rework in effect on a unit, placed on its design (the open design, else the unit's own; D0119):
   * what the schematic and board views draw. `nets`: also the design's nets with the unit's wire and
   * cut rework applied, and `pin` / `trace` answered against them ("on MB-7 U3.7 is connected to …").
   */
  "units.asBuilt": { params: { serial: string; nets?: boolean; pin?: string; trace?: { from: string; to: string } }; result: UnitAsBuilt };
  /** Which units have this rework: a part, pin or net ("R12", "U3.7", "VIN"). */
  "units.withRework": { params: { target: string }; result: { target: string; units: { serial: string; title: string; status?: UnitStatus; events: { id: string; text: string; line: string }[] }[] } };
  /**
   * Log the same rework on other units (a person's action; an agent proposes in chat). Each target must be
   * built from the same design unless `force`.
   */
  "units.applyRework": { params: { from: string; id: string; to: string[]; force?: boolean }; result: { applied: { serial: string; id: string }[]; message: string } };
  /**
   * A scanned traveler or barcode → the unit it names (D0070's parser, the workspace's serial prefix and pattern).
   * `creatable` in the answer: it looks like one of this workspace's serials (matches the pattern or prefix; with
   * neither set, only when `explicit`: a person typed it into a unit field), so creating it is worth offering;
   * the caller then makes it with `units.create`.
   */
  "units.scan": { params: { raw: string; explicit?: boolean }; result: { resolution: ScanResolution; message: string } };
  /** The printable traveler sheet (HTML with the serial as a QR code). */
  "units.traveler": { params: { serial: string }; result: { serial: string; html: string } };
  /** How serials look here (`units/README.md` front matter). `set` is a person's change. */
  "units.config": { params: { set?: SerialConfig }; result: SerialConfig };
  /**
   * File a photo in a unit's record (D0144): saved as units/<serial>/photos/<time>.jpg and logged as a "photo"
   * link with who and when. `image`: the picture (with any marks drawn on it), or `id`: one sent in the chat; `caption` what it shows.
   */
  "units.photo": { params: { serial: string; image?: { mediaType: "image/png" | "image/jpeg"; data: string }; id?: string; caption?: string }; result: { path: string; id: string; message: string } };
}

export interface UnitAsBuilt {
  serial: string;
  /** The design the marks are placed on (the open design; "" when there is none). With none, the marks still list the rework, unplaced. */
  design: string;
  /** Why the marks may not line up: the open design isn't the one the unit was built from, or there is no design to place them on. */
  designMismatch?: string;
  marks: AsBuiltMark[];
  /** With `nets`. */
  nets?: AsBuiltNets;
  /** Answer to `pin`. */
  pin?: string;
  /** Answer to `trace`: the shortest signal path on this unit, and whether it differs from the design's. */
  trace?: { result: TraceResult | null; asDesigned: TraceResult | null };
}
