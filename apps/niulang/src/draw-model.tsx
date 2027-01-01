/**
 * Draw to model in the app (batch 12 item 12, Niulang D0043–D0046; the "Draw to model" part of
 * docs/mockups/modelling.html). Draw on a part's 3D view with Draw (D, the ink layer); when the ink of this
 * camera has an arrow, the session reads it by code (`niulang.draw.read`: face, shapes, arrow, readings) and
 * the reading shows as a ghost in 3D and a card in Details, its inferred numbers dashed. No model needed
 * (hard rule 1); the chat agent does the same with niulang_draw_* and its readings arrive as proposals in
 * the tree.
 *
 *  Tab        the next reading (through ⇄ blind, circle ⇄ square, rounded ⇄ as drawn)
 *  Ctrl+Enter keep: the feature goes into the body (ink used is cleared)
 *  Ctrl+⌫     drop the reading (and the ink it read)
 *  click a number, type, Enter: keep with that number instead
 *
 * The app only holds view state; every change is a session command (D0008, Zhinü D0004).
 */
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { type DrawAnswerView, type DrawParams, findArrows, type Px, type SketchElement, type SketchPlane, type Vec3 } from "@niulang/core";
import type { NiulangCall } from "@niulang/kb/tools";
import type { InkMark, InkStore } from "@qixi/workbench";
import { isView, sameCamera, viewSpace } from "./view-ink.ts";
import { useNiulang } from "./state.tsx";
import { useKeymap } from "./keys.tsx";
import { showCombo } from "@zhinu/core";

/** The first key of an action, as the index shows it (as the mates panel does). */
function useKey() {
  const km = useKeymap();
  return (a: keyof typeof km) => (km[a]?.[0] ? showCombo(km[a][0]) : "");
}

type Run = <T>(label: string, f: () => Promise<T>) => Promise<T | undefined>;

export interface DrawDraft {
  params: DrawParams;
  answer: DrawAnswerView;
  /** 1-based, as the session numbers readings. */
  reading: number;
  /** Numbers the person typed (length / distance). */
  set: { length?: number; distance?: number };
  /** The ink marks it read (cleared on keep or drop). */
  marks: string[];
}

/** A stroke of the ink layer as points: freehand as drawn, drawn shapes (arrow, rectangle, ellipse, line) as their outline. */
export function inkPoints(st: { points: { x: number; y: number }[]; shape?: string }): Px[] {
  const p = st.points;
  if (!st.shape || p.length < 2) return p.map(({ x, y }) => ({ x, y }));
  const [a, b] = [p[0]!, p.at(-1)!];
  if (st.shape === "rect") return [{ x: a.x, y: a.y }, { x: b.x, y: a.y }, { x: b.x, y: b.y }, { x: a.x, y: b.y }, { x: a.x, y: a.y + 0.01 }].flatMap((q, i, all) => (i ? Array.from({ length: 8 }, (_, k) => ({ x: all[i - 1]!.x + ((q.x - all[i - 1]!.x) * k) / 8, y: all[i - 1]!.y + ((q.y - all[i - 1]!.y) * k) / 8 })) : []));
  if (st.shape === "ellipse") { const c = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }, rx = Math.abs(b.x - a.x) / 2, ry = Math.abs(b.y - a.y) / 2; return Array.from({ length: 49 }, (_, i) => ({ x: c.x + rx * Math.cos((i / 48) * 2 * Math.PI), y: c.y + ry * Math.sin((i / 48) * 2 * Math.PI) })); }
  if (st.shape === "arrow") {
    const ang = Math.atan2(b.y - a.y, b.x - a.x), h = Math.min(14, 0.3 * Math.hypot(b.x - a.x, b.y - a.y));
    const barb = (s: number) => ({ x: b.x - h * Math.cos(ang + s * 0.5), y: b.y - h * Math.sin(ang + s * 0.5) });
    return [...Array.from({ length: 10 }, (_, i) => ({ x: a.x + ((b.x - a.x) * i) / 9, y: a.y + ((b.y - a.y) * i) / 9 })), barb(1), { x: b.x, y: b.y }, barb(-1)];
  }
  return [{ x: a.x, y: a.y }, { x: b.x, y: b.y }];
}

/**
 * One short line when a drawing makes no feature (Niulang D0097): the directions it read ("a double arrow
 * along Top face, along X (both ways): for the chat") and what it couldn't use. Never the whole answer.
 */
export function drawNote(a: Pick<DrawAnswerView, "directions" | "notes" | "text">): string {
  const dirs = (a.directions ?? []).map((d) => d.words);
  const head = dirs.length ? `Read as ${dirs.length > 1 ? "directions" : "a direction"}: ${dirs.join("; ")}. Say what it's for in the chat.` : "";
  const nothing = a.text.split("\n").find((l) => l.startsWith("Nothing") || l.startsWith("The drawing is on"));
  const notes = a.notes.length ? `Not used: ${a.notes.map((n) => n.replace(/^not used: /, "")).join("; ")}.` : "";
  return [head, nothing ?? "", notes].filter(Boolean).join(" ") || a.text.split("\n")[0]!;
}

export function useDrawState(call: NiulangCall, item: string | undefined, run: Run, reload: (id: string) => Promise<void>, fail: (e: unknown) => void) {
  const [draft, setDraft] = useState<DrawDraft>();
  const [note, setNote] = useState<string>();
  const erase = useRef<(ids: string[]) => Promise<void>>(async () => undefined);
  useEffect(() => { setDraft(undefined); setNote(undefined); }, [item]);

  const read = useCallback((params: DrawParams, marks: string[]) => {
    void run("Reading the drawing…", async () => {
      const a = await call("draw.read", params);
      if (a.readings.length) { setDraft({ params, answer: a, reading: 1, set: {}, marks }); setNote(undefined); }
      // An arrow beside the part points something out to somebody: no feature was asked for, so nothing is said (Ben, 2026-12-31).
      else { setDraft(undefined); setNote(a.text.startsWith("Nothing to read: the drawing isn't on a part") ? undefined : drawNote(a)); }
    });
  }, [call, run]);

  const next = () => {
    if (!draft || draft.answer.readings.length < 2) return false;
    setDraft({ ...draft, reading: (draft.reading % draft.answer.readings.length) + 1, set: {} });
    return true;
  };
  const keep = () => {
    if (!draft || !item) return false;
    const d = draft;
    void run("Adding the feature…", async () => {
      await call("draw.keep", { ...d.params, reading: d.reading, ...(Object.keys(d.set).length ? { set: d.set } : {}) });
      setDraft(undefined);
      await erase.current(d.marks).catch(fail);
      await reload(item);
    });
    return true;
  };
  const drop = () => {
    if (!draft) return false;
    const d = draft;
    setDraft(undefined);
    void erase.current(d.marks).catch(fail);
    return true;
  };
  const setValue = (name: "length" | "distance", v: number) => draft && Number.isFinite(v) && setDraft({ ...draft, set: { ...draft.set, [name]: v } });
  return { draft, note, setNote, read, next, keep, drop, setValue, erase };
}

const crossV = (a: Vec3, b: Vec3): Vec3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];

/** The reading as lines in 3D: the sketch on the face and again where the pad or pocket ends, joined at the corners. */
export function ghostLines(plane: SketchPlane, elements: SketchElement[], depth: number): Vec3[][] {
  const o = plane.origin as Vec3, x = plane.xDir as Vec3, n = plane.normal as Vec3, y = crossV(n, x);
  const at = (p: [number, number], h: number): Vec3 => [o[0] + x[0] * p[0] + y[0] * p[1] + n[0] * h, o[1] + x[1] * p[0] + y[1] * p[1] + n[1] * h, o[2] + x[2] * p[0] + y[2] * p[1] + n[2] * h];
  const out: Vec3[][] = [];
  for (const e of elements) {
    const pts: [number, number][] = e.type === "line" ? [e.from, e.to]
      : e.type === "circle" ? Array.from({ length: 41 }, (_, i) => [e.center[0] + e.radius * Math.cos((i / 40) * 2 * Math.PI), e.center[1] + e.radius * Math.sin((i / 40) * 2 * Math.PI)] as [number, number])
      : e.type === "arc" ? (() => { const r = Math.hypot(e.from[0] - e.center[0], e.from[1] - e.center[1]); const a0 = Math.atan2(e.from[1] - e.center[1], e.from[0] - e.center[0]); let a1 = Math.atan2(e.to[1] - e.center[1], e.to[0] - e.center[0]); if (e.ccw !== false) { while (a1 <= a0) a1 += 2 * Math.PI; } else { while (a1 >= a0) a1 -= 2 * Math.PI; } return Array.from({ length: 17 }, (_, i) => [e.center[0] + r * Math.cos(a0 + ((a1 - a0) * i) / 16), e.center[1] + r * Math.sin(a0 + ((a1 - a0) * i) / 16)] as [number, number]); })()
      : [];
    if (pts.length < 2) continue;
    out.push(pts.map((p) => at(p, 0)), pts.map((p) => at(p, depth)));
    const posts = e.type === "line" ? [pts[0]!] : e.type === "circle" ? [0, 10, 20, 30].map((i) => pts[i]!) : [pts[0]!, pts.at(-1)!];
    for (const p of posts) out.push([at(p, 0), at(p, depth)]);
  }
  return out;
}

/**
 * The 3D view's part of it: watches this camera's ink on the open part; when it has an arrow, reads it.
 * Draws the reading's ghost and a line of words over the view.
 */
export function DrawModelLayer({ ink, host }: { ink: InkStore; host: React.RefObject<HTMLDivElement | null> }) {
  const s = useNiulang();
  const d = s.draw;
  const marks = useSyncExternalStore(ink.subscribe, () => ink.marks());
  d.erase.current = (ids) => (ids.length ? ink.erase(ids) : Promise.resolve());
  const model = s.model;
  const cur = (() => {
    const v = s.viewer.current, el = host.current;
    if (!v || !el || !el.clientHeight || !model) return undefined;
    const c = v.getCamera();
    return viewSpace(model.id, model.title, { position: c.position, target: c.target, up: c.up, fov: c.fov }, [el.clientWidth, el.clientHeight]);
  })();
  const here = useMemo(() => (cur ? marks.filter((m: InkMark) => isView(m.space) && m.space.item === cur.item && sameCamera(m.space, cur) && m.origin === "human") : []), [marks, cur && JSON.stringify(cur.camera), cur?.item]);
  const key = here.map((m) => m.id).join(",");
  const last = useRef("");
  useEffect(() => {
    if (!cur || !model || model.kind !== "item" || !here.length || key === last.current) return;
    const space = here[0]!.space as typeof cur;
    const strokes = here.flatMap((m) => m.strokes.map(inkPoints)).filter((p) => p.length >= 2);
    if (!findArrows(strokes).length) return; // ink without an arrow is only ink (for the chat)
    const t = setTimeout(() => {
      last.current = key;
      d.read({ item: model.id, strokes, camera: { position: [...space.camera.position], target: [...space.camera.target], up: [...(space.camera.up ?? [0, 0, 1])], ...(space.camera.fov ? { fov: space.camera.fov } : {}) }, size: [space.size[0], space.size[1]] }, here.map((m) => m.id));
    }, 450);
    return () => clearTimeout(t);
  }, [key, model?.id]);
  // The ghost of the reading shown.
  const r = d.draft?.answer.readings.find((x) => x.rank === d.draft!.reading);
  useEffect(() => {
    const v = s.viewer.current;
    if (!v) return;
    if (!r || !d.draft?.answer.face) { v.setDrawGhost(undefined); return; }
    const f = r.feature as { feature: string; sketch?: { elements: SketchElement[] }; length?: number; type?: string; params?: { distance?: number } };
    const face = d.draft.answer.face;
    const len = d.draft.set.length ?? f.length;
    const depth = f.feature === "pad" ? (len ?? 0) : f.feature === "pocket" ? -(f.type === "through-all" && d.draft.set.length === undefined ? face.thickness ?? 5 : len ?? 0) : (d.draft.set.distance ?? f.params?.distance ?? 0);
    const els = f.sketch?.elements ?? [];
    v.setDrawGhost(els.length ? ghostLines(face.plane, els, depth) : undefined);
    return () => v.setDrawGhost(undefined);
  }, [r, d.draft?.set.length, d.draft?.set.distance, s.loaded]);
  if (!d.draft && !d.note) return null;
  const a = d.draft?.answer;
  return (
    <div className="nl-mate-hud nl-draw-hud" data-testid="draw-hud">
      {a ? `Drawing on: ${a.face?.name ?? "?"} · ${a.shapes.filter((x) => x.kind !== "line").map((x) => x.words).join(", ") || "no shape"} · ${a.arrow ? `arrow ${a.arrow.along === "in" ? "in" : a.arrow.along === "out" ? "out" : "along the face"} ≈ ${a.arrow.depth.toFixed(1)} mm` : "no arrow"}` : d.note}
    </div>
  );
}

const fmt = (v: number) => `${Number(v.toFixed(2))}`;

/** In Details: the reading as a proposal (Keep / Drop / Tab), the numbers code chose dashed, the checks. */
export function DrawSection() {
  const s = useNiulang();
  const key = useKey();
  const d = s.draw;
  const draft = d.draft;
  if (!draft) return null;
  const r = draft.answer.readings.find((x) => x.rank === draft.reading)!;
  const editable = (name: string) => name === "length" || name === "distance";
  return (
    <section className="nl-proposed nl-draw" data-testid="draw-proposal">
      <h3>From your drawing <span className="badge badge-unverified">read by code</span></h3>
      <p data-testid="draw-title"><b>{r.title}</b></p>
      <div className="nl-draw-values">
        {r.values.map((v) => (
          <label key={v.name} className="row" title={v.why}>
            <span className="muted">{v.label}</span>
            {editable(v.name) ? (
              <input key={`${draft.reading}:${v.name}`} className={`field-input nl-num${v.inferred && draft.set[v.name as "length"] === undefined ? " inferred" : ""}`} type="number" step="any" defaultValue={v.value} aria-label={v.label}
                onKeyDown={(e) => { if (e.key === "Enter") { d.setValue(v.name as "length", Number((e.target as HTMLInputElement).value)); (e.target as HTMLInputElement).blur(); } }}
                onBlur={(e) => d.setValue(v.name as "length", Number(e.target.value))} />
            ) : <span className={`nl-num${v.inferred ? " nl-inferred" : ""}`}>{fmt(v.value)} {v.unit}</span>}
            {v.inferred && <span className="muted nl-small">inferred{v.drawn !== undefined ? `, drawn ${fmt(v.drawn)}` : ""}</span>}
          </label>
        ))}
      </div>
      <p className="muted nl-small">Why: {r.reason}</p>
      {draft.answer.readings.length > 1 && (
        <div className="row" data-testid="draw-readings">
          <span className="muted">Other readings <kbd>{key("nextReading")}</kbd>:</span>
          {draft.answer.readings.map((x) => (
            <button key={x.rank} type="button" className={`chip${x.rank === draft.reading ? " on" : ""}`} onClick={() => x.rank !== draft.reading && d.next()} title={x.title}>{x.op === "pocket" ? ((x.feature as { type?: string }).type === "through-all" ? "Through" : "Blind") : x.op === "pad" ? "Pad" : "Push/pull"} {x.rank}</button>
          ))}
        </div>
      )}
      <p className="nl-small" data-testid="draw-checks">Checked by code: {r.checks.map((c) => `${c.name} ${c.ok ? "✓" : "✗"}`).join(" · ")}</p>
      <div className="row">
        <button type="button" className="primary" onClick={() => d.keep()}>Keep <kbd>{key("keepProposal")}</kbd></button>
        <button type="button" className="mini" onClick={() => d.drop()}>Drop <kbd>{key("dropProposal")}</kbd></button>
      </div>
      {draft.answer.notes.length > 0 && <p className="muted nl-small">{draft.answer.notes.join("; ")}</p>}
    </section>
  );
}

/** The key strip for a part while a reading is shown (words + keys, as the mates' strip). */
export function DrawStrip() {
  const s = useNiulang();
  const key = useKey();
  const d = s.draw;
  if (s.model?.kind !== "item" || !d.draft) return null;
  const entries: [string, string, () => void][] = [["Keep", key("keepProposal"), () => d.keep()], ["Drop", key("dropProposal"), () => d.drop()], ...(d.draft.answer.readings.length > 1 ? [["Other readings", key("nextReading"), () => d.next()] as [string, string, () => void]] : []), ["Draw more", key("ink"), () => undefined]];
  return (
    <div className="nl-strip" data-testid="draw-strip">
      <span className="muted">Proposal:</span>
      {entries.map(([word, k, f]) => (
        <button key={word} type="button" className="chip" onClick={f}>{word}{k && <kbd>{k}</kbd>}</button>
      ))}
    </div>
  );
}
