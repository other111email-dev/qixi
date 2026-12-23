/**
 * The footprint box (D0305): the footprint from above (FootprintPreview, D0176) or in 3D with its own
 * model (Footprint3D), switched by a 2D / 3D pair of chips. The choice is the person's (prefs
 * `footprintView`, kept by the session server like the other preferences, D0035). Used by the library
 * view and the BOM's part strip (PartViews, batch 13 item 1).
 */
import type { Footprint } from "@zhinu/core";
import { Suspense } from "react";
import { lazyChunk } from "@qixi/workbench";
import { useZhinu } from "./context.tsx";
import { FootprintPreview } from "./FootprintChooser.tsx";

// three.js and the STEP reader load only when someone asks for 3D.
const Footprint3D = lazyChunk(() => import("./Footprint3D.tsx"), "Footprint3D");

export function FootprintView({ fp, noPin }: { fp: Footprint; noPin?: ReadonlySet<string> }) {
  const z = useZhinu();
  const client = z.src.mode === "live" ? z.src.client : undefined;
  const mode = z.prefs.footprintView ?? "2d";
  const set = (m: "2d" | "3d") => m !== mode && z.setPrefs({ footprintView: m });
  return (
    <div className="fp-view" data-mode={mode}>
      <div className="fp-view-modes" role="group" aria-label="Footprint view">
        <button className={`chip${mode === "2d" ? " on" : ""}`} aria-pressed={mode === "2d"} onClick={() => set("2d")} title="The footprint from above">2D</button>
        <button className={`chip${mode === "3d" ? " on" : ""}`} aria-pressed={mode === "3d"} onClick={() => set("3d")} title="The footprint's 3D model on its pads (KiCad's 3D models on this computer)">3D</button>
      </div>
      {mode === "2d" ? (
        <FootprintPreview fp={fp} {...(noPin ? { noPin } : {})} />
      ) : (
        <Suspense fallback={<div className="fp-3d fp-3d-note muted" data-state="loading">Reading the 3D model…</div>}>
          <Footprint3D fp={fp} {...(client ? { client } : {})} />
        </Suspense>
      )}
    </div>
  );
}
