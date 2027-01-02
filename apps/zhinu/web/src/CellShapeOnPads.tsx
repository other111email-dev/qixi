/**
 * A library part's own 3D shape on its pads (Q0593): what every board shows where the part is placed, and the numbers to
 * change when it lies wrong. The server says how it lies (`models3d.cell`: set, as drawn, or fitted to the pads) and keeps
 * a change (`models3d.place`), the same as the agent's `add_model_file` with only a placement. Drawn by Footprint3D.
 */
import { applyMat4, footprintModelMatrix, type Methods, type SessionClient, type ShapePlacement } from "@zhinu/core";
import { Suspense, useEffect, useState } from "react";
import { lazyChunk } from "@qixi/workbench";
import { loadModel, sameContent } from "./board/models3d.ts";

const Footprint3D = lazyChunk(() => import("./Footprint3D.tsx"), "Footprint3D");
type Lies = Methods["models3d.cell"]["result"];

/** How a cell's shape lies on its footprint; undefined while asking, null when there is nothing to say (an older server). */
export function useShapeOnPads(client: SessionClient | undefined, library: string, cell: string, has: boolean): [Lies | null | undefined, () => void] {
  const [lies, setLies] = useState<Lies | null>();
  const [tick, setTick] = useState(0);
  const again = () => setTick((n) => n + 1);
  useEffect(() => setLies(undefined), [library, cell]);
  useEffect(() => {
    if (!client || !has) return setLies(null);
    let gone = false;
    client.call("models3d.cell", { library, cell }).then((r) => { if (gone) return; if (r.path) sameContent(r.path, r.hash); setLies(r); }, () => !gone && setLies(null));
    return () => void (gone = true);
  }, [client, library, cell, has, tick]);
  useEffect(() => {
    const off = [client?.on("models3d", again), client?.on("libraries", again)];
    return () => off.forEach((f) => f?.());
  }, [client]);
  return [lies, again];
}

/** The shape's box under a placement. */
async function boxOf(client: SessionClient, path: string, p: ShapePlacement) {
  const read = await loadModel(client, path), m = footprintModelMatrix(p), lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
  if (!("result" in read)) throw new Error(read.missing);
  for (const { attributes: { position: { array } } } of read.result.meshes) for (let k = 0; k < array.length; k += 3) {
    const q = applyMat4(m, { x: array[k]!, y: array[k + 1]!, z: array[k + 2]! });
    [q.x, q.y, q.z].forEach((v, i) => (lo[i] = Math.min(lo[i]!, v), hi[i] = Math.max(hi[i]!, v)));
  }
  return { x: (lo[0]! + hi[0]!) / 2, y: (lo[1]! + hi[1]!) / 2, z: lo[2]! };
}
const round = (v: number) => Math.round(v * 1000) / 1000 + 0;

export function CellShapeOnPads({ client, library, cell, lies, again }: { client: SessionClient; library: string; cell: string; lies: Lies; again: () => void }) {
  const [busy, setBusy] = useState(false);
  const at = lies.placement;
  const place = (next: () => Promise<ShapePlacement | null> | ShapePlacement | null) => {
    setBusy(true);
    Promise.resolve().then(next).then((placement) => client.call("models3d.place", { library, cell, placement })).then(again)
      .catch((e: Error) => window.dispatchEvent(new CustomEvent("zhinu-toast", { detail: e.message }))).finally(() => setBusy(false));
  };
  // Turned in place: its middle and its lowest point stay where they are.
  const turn = (axis: "x" | "y" | "z") => at && place(async () => {
    const next = { ...at, rotate: { ...at.rotate, [axis]: (at.rotate[axis] + 90) % 360 } }, was = await boxOf(client, lies.path!, at), now = await boxOf(client, lies.path!, next);
    return { ...next, offset: { x: round(at.offset.x + was.x - now.x), y: round(at.offset.y + was.y - now.y), z: round(at.offset.z + was.z - now.z) } };
  });
  return (
    <>
      <Suspense fallback={<div className="fp-3d fp-3d-note muted" data-state="loading">Reading the 3D model…</div>}>
        <Footprint3D fp={{ ...lies.pads!, models: at ? [{ path: lies.path!, ...at }] : [] }} client={client} />
      </Suspense>
      <div className="libview-caption" data-shape={lies.how ?? "none"}>{lies.text}</div>
      <div className="libview-3d-place">
        {at && <>
          <button className="mini" disabled={busy} title="Turn the shape a quarter on the board" onClick={() => turn("z")}>Turn</button>
          <button className="mini" disabled={busy} title="Tip the shape a quarter about its own x axis" onClick={() => turn("x")}>Tip</button>
          <button className="mini" disabled={busy} title="Tip the shape a quarter about its own y axis" onClick={() => turn("y")}>Tip sideways</button>
          {(["x", "y", "z"] as const).map((k) => (
            <label key={k}>{k}{" "}
              <input key={at.offset[k]} className="field-input help-num" type="number" step={0.05} disabled={busy} defaultValue={at.offset[k]} aria-label={`Offset ${k}, mm`}
                onKeyDown={(e) => e.key === "Enter" && e.currentTarget.blur()}
                onBlur={(e) => { const v = Number(e.currentTarget.value); if (e.currentTarget.value !== "" && Number.isFinite(v) && v !== at.offset[k]) place(() => ({ ...at, offset: { ...at.offset, [k]: v } })); }} />
            </label>
          ))}
          <span className="muted">mm</span>
        </>}
        {!at && <button className="mini" disabled={busy} onClick={() => place(() => ({ offset: { x: 0, y: 0, z: 0 }, rotate: { x: 0, y: 0, z: 0 }, scale: { x: 1, y: 1, z: 1 } }))}>Place it by hand</button>}
        {lies.how === "set" && <button className="mini" disabled={busy} title="Forget the numbers set here: as drawn, or fitted to the pads" onClick={() => place(() => null)}>Fit to the pads</button>}
      </div>
    </>
  );
}
