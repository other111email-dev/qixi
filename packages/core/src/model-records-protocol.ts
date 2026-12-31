/**
 * 3D model records over the session (D0425–D0428): `models3d.*`. Host: packages/server/src/model-records.ts.
 */
import type { LedColour } from "./model-gen.ts";
import type { FootprintModels, Model3dCheck, Model3dChoice, Model3dDatasheet, Model3dDimension, Model3dRecord, Model3dSource } from "./model-records.ts";

export interface Model3dRecordsSummary {
  footprint: string;
  file: string;
  models: { id: string; line: string; status: Model3dRecord["status"]; kind: Model3dRecord["source"]["kind"]; checked: boolean; ok?: boolean; level: string }[];
  chosen?: { model: string; reason: string; by: string; at: string; mpn?: string };
}

export interface Models3dMethods {
  /** Every footprint with model records in the workspace. */
  "models3d.list": { params: Record<string, never>; result: { footprints: Model3dRecordsSummary[] } };
  /** A footprint's records (all models, every choice), plus the policy's 3D model order. */
  "models3d.get": { params: { footprint: string }; result: { records?: FootprintModels; file: string; order: string[]; text: string } };
  /**
   * A KiCad library model for a footprint, recorded with its source (D0426). `from`: "installed" reads KiCad's
   * installed 3D models (no network), "fetch" downloads it from KiCad's library at `tag` (default 9.0.8),
   * "auto" (default) installed when there, else fetch. Identical bytes already recorded: the same record.
   */
  "models3d.fetchKicad": { params: { footprint?: string; path?: string; tag?: string; from?: "auto" | "installed" | "fetch" }; result: { record: Model3dRecord; footprint: string; fetched: boolean; reused: boolean; text: string } };
  /** Bring a model file in (a maker's STEP, EasyEDA's, a generator's, H2): base64, or a path on this computer. */
  "models3d.add": {
    /** `cell` (Niulang 0229, additive): a library cell's id instead of a footprint: the STEP becomes the cell's 3D model (`views.model3d.stored`); a model built in Niulang (`niulang-from-datasheet`) only goes on a cell. */
    params: { footprint?: string; cell?: string; name: string; base64?: string; path?: string; source: Model3dSource; datasheet?: Model3dDatasheet; placement?: Model3dRecord["placement"]; fetchedAt?: string };
    /** `trashed` (batch 37 s4, additive): with `cell`, the STEP Niulang had saved for the cell (`<cell>-3d.step`), now in the Qixi trash. */
    result: { record: Model3dRecord; reused: boolean; trashed?: string[] };
  };
  /** Check one model against the footprint (box, pads, pin 1, datasheet dimensions): failing rejects it with the reasons as its note. */
  "models3d.check": { params: { footprint: string; model: string; dimensions?: Model3dDimension[] }; result: { record: Model3dRecord; check: Model3dCheck; text: string } };
  /** Pick the model a footprint (or one part, `mpn`) uses, with the reason; differing from the policy's order needs `differsBecause`. */
  "models3d.choose": { params: { footprint: string; model: string; reason: string; differsBecause?: string; mpn?: string }; result: { choice: Model3dChoice; text: string } };
  /**
   * Generate a footprint's model with Zhinü's generators (batch 22 H2, D0430): chip passives, SOIC / QFP, QFN / DFN,
   * pin headers, electrolytic caps; materials, pin-1 dot, polarity mark and the printed `value`. Recorded as
   * `zhinu-generator` (generator id, version, inputs and their hash) and checked; same footprint and options, same
   * model (the same record). `choose` picks it too (a marked model only for one part: `mpn`).
   */
  "models3d.generate": {
    params: { footprint: string; value?: string; colour?: LedColour; height?: number; mpn?: string; choose?: { reason: string; differsBecause?: string } };
    result: { record: Model3dRecord; reused: boolean; check: Model3dCheck; notes: string[]; chosen?: Model3dChoice; text: string };
  };
  /**
   * The chosen model for each part (the 3D views, D0431): per part number when one of `mpns` has its own choice, else
   * the footprint's; null when none is chosen (the view draws the footprint's own model line). `path` is relative to
   * the workspace, for footprint.model.
   */
  "models3d.chosenFor": {
    params: { parts: { footprint?: string; mpns?: string[]; ref?: string }[] };
    result: { chosen: ({ footprint: string; model: string; path: string; line: string; placement?: Model3dRecord["placement"]; mpn?: string; } | null)[] };
  };
  /** A person verifies or disputes a model (D0016: only people verify; anyone may dispute with a reason). */
  "models3d.verify": { params: { footprint: string; model: string; level: "verified" | "disputed"; note: string }; result: { record: Model3dRecord } };
}

export interface Models3dEvents {
  models3d: { footprint: string; at: string };
}
