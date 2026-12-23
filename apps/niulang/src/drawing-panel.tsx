/**
 * The Drawing window (add-on `drawings`, Niulang D0174–D0178, batch 20 item E): a part's drawing as its own
 * window of the shell (D0025: pop out, maximise, close), the same paradigm as the 3D view (Zhinü D0352, Niulang
 * D0103, D0104): no toolbar, one key strip at the bottom that says what the keys do now.
 *
 *  - **Shift+O** (3D view, a part open): open the part's drawing, making one (front, top, right, iso; A4,
 *    third angle) when it has none.
 *  - In the window: **M** Dimension: click two lines (two faces seen edge-on, a hole's outline) → the distance;
 *    click a circle, then Enter → its Ø (R → its radius). Esc leaves. A click on a dimension's number selects
 *    it; **Delete** removes it. **S / P / X** write SVG, PDF, DXF next to the part. **F** fits the sheet.
 *
 *  - **C** Section (Niulang 0245): click a hole or a place in a view, then Enter (upright, or along a shaft), **V** or
 *    **H**, or click a second hole for a line through both. **E** Detail (enlarge; D is Draw in every window): press on the middle, drag the circle.
 *    **B** Cut away: draw a loop round the place, then Enter (to the part's middle) or click how deep, in any view. A
 *    click on a view's name or letter, or on a cut's border, selects it: **+ / −** its scale, **0** the default scale,
 *    **T** looks from the other side, **Delete** removes it.
 *
 * A harness drawing (batch 36 Y, Niulang 0235: a cable route laid flat; the Cables row's Harness drawing) shows the
 * same way; its lengths come dimensioned from the route, so Dimension is off there, and it reads again when the
 * assembly (the route) or the cable's schematic (the wire list) changes.
 *
 * Everything goes through the `niulang.drawing.*` commands, as the agent's tools do; the sheet is the server's
 * SVG (ids on), so what is clicked is what the server draws. It reads again when the part or the drawing
 * changes (kbChanged, D0052).
 */
import { useEffect, useMemo, useRef, useState } from "react";
import { type CommandDef, KeyStrip, registerCommands, setSituation } from "@qixi/workbench";
import { type DrawingAnswer, isStandardView, outlineOf, SCALES, scaleWords, type ViewPick } from "@niulang/core";
import { useNiulang } from "./state.tsx";

/** The window's own keys (not rebindable yet: listed in the hotkey index through the commands below). */
const KEYS = { dimension: "m", diameter: "enter", radius: "r", remove: "delete", svg: "s", pdf: "p", dxf: "x", fit: "f", section: "c", detail: "e", cutaway: "b", apply: "enter", vertical: "v", horizontal: "h", turn: "t", larger: "+", smaller: "-", same: "0", done: "escape" } as const;
type Key = keyof typeof KEYS;
type Tool = "dimension" | "section" | "detail" | "cutaway";
type P2 = [number, number];

/** Open (or make) the open part's drawing: Shift+O and the 3D view's strip. */
export async function openDrawingOfOpenPart(s: ReturnType<typeof useNiulang>) {
  const item = s.model?.kind === "item" ? s.model.id : undefined;
  if (!item) return s.setError(s.model ? "Drawings are of parts so far: open a part" : "Open a part first, then Shift+O makes its drawing");
  await s.run("Making the drawing…", async () => {
    const list = await s.client.call("niulang.drawing.list", { item });
    const id = list[0]?.id ?? (await s.client.call("niulang.drawing.create", { item })).drawing.id;
    window.dispatchEvent(new CustomEvent("niulang-panel", { detail: { id: `drawing:${id}`, params: { drawing: id } } }));
  });
}

/** The 3D view's command for it (strip "niulang.idle", the hotkey index). */
export function drawingCommands(s: () => ReturnType<typeof useNiulang>, key: string | undefined): CommandDef[] {
  return [{ id: "view.drawing", title: "Drawing of this part: front, top, side and iso views, dimensions, PDF / DXF / SVG", short: "Drawing", where: "3D view", action: "drawing", kind: "view", words: ["drawing", "2d", "views", "print", "pdf", "dxf", "techdraw", "blueprint"], ...(key ? { key } : {}), strip: ["niulang.idle"], disabled: () => (s().model?.kind === "item" ? false : "Open a part first"), run: () => void openDrawingOfOpenPart(s()) }];
}

type Pick = { line: number; view: string; circle: boolean };

export function DrawingPanel({ drawing: id, onTitle }: { drawing: string; onTitle(t: string): void }) {
  const s = useNiulang();
  const [a, setA] = useState<DrawingAnswer>();
  const [err, setErr] = useState<string>();
  const [tool, setTool] = useState<Tool | undefined>();
  /** Section: what was clicked first. Cut away: the outline, waiting for its depth. (Niulang 0245) */
  const [cut, setCut] = useState<{ of: string; pick: ViewPick; mark: P2 } | undefined>();
  const [outline, setOutline] = useState<{ of: string; pts: P2[]; mark: P2[] } | undefined>();
  /** A drag on the sheet (sheet mm): a detail's circle, a cut away's loop. */
  const [drag, setDrag] = useState<P2[] | undefined>();
  /** The view (or broken-out section) selected by its name, letter or border. */
  const [view, setView] = useState<string>();
  const [picks, setPicks] = useState<Pick[]>([]);
  const [sel, setSel] = useState<string>();
  const [note, setNote] = useState<string>();
  const [zoom, setZoom] = useState(1);
  /** The click a browser sends after a drag: not a click of its own (it would pick a cut-away's depth). */
  const drew = useRef(false);
  const box = useRef<HTMLDivElement>(null);
  const sheet = useRef<HTMLDivElement>(null);
  const call = s.client.call.bind(s.client);

  const load = () => call("niulang.drawing.get", { drawing: id }).then((r) => { setA(r); setErr(undefined); onTitle(`Drawing · ${r.drawing.title}`); }, (e: Error) => setErr(e.message));
  useEffect(() => { void load(); }, [id]);
  // The part or the drawing changed (the agent, another window, a feature edit): read it again.
  useEffect(() => s.client.on("kbChanged", (c) => { if (c.paths.some((p) => p.includes("/views/3d/") || p.includes("/views/drawing/") || p.includes("/views/assembly/") || p.includes("/views/schematic/") || p.endsWith("drawings.json") || p.includes("/mechanical/") || p.endsWith(".step"))) void load(); }), [id]);

  const situation = tool === "dimension" ? "niulang.drawing.dim" : tool === "section" ? "niulang.drawing.section" : tool === "cutaway" ? "niulang.drawing.cutaway" : tool ? "niulang.drawing.detail" : view ? "niulang.drawing.view" : "niulang.drawing";
  const viewOf = (v = view) => a?.views.find((x) => x.id === v);
  const leave = () => { setTool(undefined); setPicks([]); setSel(undefined); setView(undefined); setCut(undefined); setOutline(undefined); setDrag(undefined); };
  /** drawing.view (Niulang 0245): the answer shown, what was made selected, a refusal said. */
  const change = async (p: Omit<Parameters<typeof call<"niulang.drawing.view">>[1], "drawing">, said: (r: DrawingAnswer & { added?: string }) => string) => {
    try {
      const r = await call("niulang.drawing.view", { drawing: id, ...p });
      setA(r);
      leave();
      if (r.added && p.add) setView(r.added);
      else if (!p.remove) setView(p.view);
      setNote(said(r));
    } catch (e) { setNote((e as Error).message); }
  };
  const nameOf = (r: DrawingAnswer & { added?: string }) => r.views.find((v) => v.id === r.added)?.title ?? "the cut-away";
  const makeSection = (more: { line?: "vertical" | "horizontal"; to?: ViewPick }) => cut && void change({ add: "section", of: cut.of, through: cut.pick, ...more }, (r) => `Added ${nameOf(r)}: T looks from the other side, + and − change its scale`);
  const makeCutaway = (depth?: ViewPick) => outline && void change({ add: "breakout", of: outline.of, outline: outline.pts, ...(depth ? { depth } : {}) }, () => `Cut away ${depth ? "to there" : "to the part's middle"}`);
  const act = useRef<(k: Key) => void>(() => undefined);
  act.current = (k) => {
    if (!a) return;
    const dimension = async (p: Parameters<typeof call<"niulang.drawing.dimension">>[1]) => {
      try {
        const r = await call("niulang.drawing.dimension", p);
        setA(r);
        setNote(r.added ? `Added ${r.added.text} in the ${r.added.view} view` : "Removed");
      } catch (e) { setNote((e as Error).message); }
      setPicks([]);
    };
    if (a.harness && !["svg", "pdf", "dxf", "fit", "done"].includes(k)) return; // a harness's lengths are the route's, and it is one view
    if (k === "dimension" || k === "section" || k === "detail" || k === "cutaway") {
      const same = tool === k;
      leave();
      if (!same) setTool(k);
      setNote(same ? undefined : { dimension: undefined, section: "Click a hole, a shaft or a place to cut through", detail: "Press on the middle of the place and drag the circle", cutaway: "Draw a loop round the place to cut away" }[k]);
    }
    else if (k === "done") { leave(); setNote(undefined); }
    else if (k === "apply" || k === "vertical" || k === "horizontal") {
      if (tool === "section") makeSection(k === "apply" ? {} : { line: k });
      else if (tool === "cutaway" && k === "apply") makeCutaway();
    }
    else if (k === "turn" && view) { const s = a.drawing.views.find((v) => v.id === view)?.section; if (s) void change({ view, flip: !s.flip }, () => `${viewOf()?.title} looks from the other side`); }
    else if ((k === "larger" || k === "smaller" || k === "same") && viewOf()) {
      const now = viewOf()!.scale;
      const next = k === "same" ? null : k === "larger" ? [...SCALES].reverse().find((x) => x > now + 1e-9) : SCALES.find((x) => x < now - 1e-9);
      if (next !== undefined) void change({ view, scale: next }, (r) => `${viewOf()?.title}: ${scaleWords(r.views.find((v) => v.id === view)?.scale ?? now)}`);
    }
    else if (k === "remove" && view) { const v = viewOf(); if (!v || !isStandardView(v.kind)) void change({ remove: view }, () => `Removed ${v?.title ?? "the cut-away"}`); }
    else if ((k === "diameter" || k === "radius") && tool && picks.length === 1) void dimension({ drawing: id, view: picks[0]!.view, type: k, a: { line: picks[0]!.line } });
    else if (k === "remove" && sel) { void dimension({ drawing: id, remove: sel }); setSel(undefined); }
    else if (k === "svg" || k === "pdf" || k === "dxf") void s.run(`Writing ${k.toUpperCase()}…`, async () => setNote((await call("niulang.drawing.export", { drawing: id, format: k })).text));
    else if (k === "fit") setZoom(1);
  };

  const defs = useMemo<CommandDef[]>(() => {
    const d = (k: Key, title: string, short: string, strip: string[], extra: Partial<CommandDef> = {}): CommandDef => ({ id: `drawing.${k}`, title, short, where: "Drawing", key: KEYS[k], strip, run: () => act.current(k), ...extra });
    const picked = viewOf(), standard = !!picked && isStandardView(picked.kind);
    const noView = () => (picked ? false : "Click a view's name first");
    const harness = () => (a?.harness ? "A harness drawing is one view, the route laid flat" : false);
    return [
      d("dimension", "Dimension: click two lines (faces seen edge-on, a hole's outline) for the distance; a circle then Enter for its Ø", "Dimension", ["niulang.drawing", "niulang.drawing.dim"], { words: ["dimension", "measure", "distance", "diameter"], active: () => tool === "dimension", disabled: () => (a?.harness ? "A harness drawing's lengths come dimensioned from the route" : false) }),
      d("diameter", "Ø of the circle clicked", "Ø", ["niulang.drawing.dim"], { disabled: () => (picks.length === 1 && picks[0]!.circle ? false : "Click a circle first") }),
      d("radius", "Radius of the circle clicked", "R", ["niulang.drawing.dim"], { disabled: () => (picks.length === 1 && picks[0]!.circle ? false : "Click a circle first") }),
      d("remove", "Remove the selected dimension, section, detail or cut-away", "Remove", ["niulang.drawing", "niulang.drawing.view"], { disabled: () => (sel || (view && !standard) ? false : view ? "A standard view stays (the agent or drawing.edit chooses those)" : "Click a dimension's number or a section's name first") }),
      d("section", "Section: click a hole, a shaft or a place in a view; the part is cut there and hatched", "Section", ["niulang.drawing", "niulang.drawing.section"], { words: ["section", "cut", "cross-section", "hatch"], active: () => tool === "section", disabled: harness }),
      d("detail", "Detail: press on the middle of a place in a view and drag a circle; it is drawn again, larger", "Detail", ["niulang.drawing", "niulang.drawing.detail"], { words: ["detail", "enlarge", "zoom", "magnify"], active: () => tool === "detail", disabled: harness }),
      d("cutaway", "Cut away (broken-out section): draw a loop in a view, then Enter or click how deep", "Cut away", ["niulang.drawing", "niulang.drawing.cutaway"], { words: ["broken-out", "breakout", "cutaway", "section"], active: () => tool === "cutaway", disabled: harness }),
      d("apply", "Make it: a section upright (along a shaft seen from the side), a cut-away to the part's middle", "Make", ["niulang.drawing.section", "niulang.drawing.cutaway"], { disabled: () => (cut || outline ? false : tool === "cutaway" ? "Draw a loop first" : "Click where to cut first") }),
      d("vertical", "An upright cut", "Upright", ["niulang.drawing.section"], { disabled: () => (cut ? false : "Click where to cut first") }),
      d("horizontal", "A level cut", "Level", ["niulang.drawing.section"], { disabled: () => (cut ? false : "Click where to cut first") }),
      d("larger", "The selected view's scale: the next larger standard one", "Larger", ["niulang.drawing.view"], { disabled: noView }),
      d("smaller", "The selected view's scale: the next smaller standard one", "Smaller", ["niulang.drawing.view"], { disabled: noView }),
      d("same", "The selected view's default scale (the sheet's; a detail: twice its parent's)", "Default scale", ["niulang.drawing.view"], { disabled: noView }),
      d("turn", "Look at the section from the other side", "Turn round", ["niulang.drawing.view"], { disabled: () => (picked?.kind === "section" ? false : "Select a section first") }),
      d("pdf", "Export PDF (next to the part)", "PDF", ["niulang.drawing"], { words: ["print", "export"] }),
      d("dxf", "Export DXF (R12, mm; for CAD and laser cutting)", "DXF", ["niulang.drawing"], { words: ["export", "laser", "cad"] }),
      d("svg", "Export SVG", "SVG", ["niulang.drawing"], { words: ["export"] }),
      d("fit", "Fit the sheet in the window", "Fit", ["niulang.drawing"]),
      d("done", "Done: leave the tool", "Done", ["niulang.drawing.dim", "niulang.drawing.section", "niulang.drawing.detail", "niulang.drawing.cutaway", "niulang.drawing.view"]),
    ];
  }, [tool, picks, sel, a, view, cut, outline]);
  useEffect(() => registerCommands(defs), [defs]);

  // A thin line is hard to hit: each view line gets a wide transparent copy above it that takes the click.
  useEffect(() => {
    const el = sheet.current;
    if (!el) return;
    for (const n of [...el.querySelectorAll("[data-line]:not(.hit)")]) {
      const c = n.cloneNode() as Element;
      c.classList.add("hit");
      c.removeAttribute("stroke-dasharray");
      n.parentNode?.appendChild(c);
    }
  }, [a]);

  // The SVG's clickable parts, lit by state.
  useEffect(() => {
    const el = sheet.current;
    if (!el) return;
    for (const n of el.querySelectorAll("[data-line]")) n.classList.toggle("on", picks.some((p) => p.view === n.getAttribute("data-view") && String(p.line) === n.getAttribute("data-line")));
    const ok = a?.dims.filter((x) => x.state === "ok") ?? [];
    for (const n of el.querySelectorAll("[data-dim]")) n.classList.toggle("on", ok[Number(n.getAttribute("data-dim"))]?.id === sel);
    for (const n of el.querySelectorAll("[data-name]")) n.classList.toggle("on", !!view && n.getAttribute("data-name") === view);
    for (const n of el.querySelectorAll("[data-broken]")) n.classList.toggle("on", !!view && n.getAttribute("data-broken") === view);
  }, [picks, sel, a, view]);

  /** The pointer on the sheet, in sheet mm (y up). */
  function onSheet(e: { clientX: number; clientY: number }): P2 | undefined {
    const svg = sheet.current?.querySelector("svg");
    const m = svg?.getScreenCTM();
    if (!m || !a) return undefined;
    const p = new DOMPoint(e.clientX, e.clientY).matrixTransform(m.inverse());
    return [p.x, a.sheet[1] - p.y];
  }
  /** The view a place on the sheet is in (a few mm round it count), and the place in the view's own 2D (model mm). */
  const inView = (s: P2) => {
    const M = 4;
    const v = a?.views.find((x) => s[0] >= x.box[0][0] - M && s[0] <= x.box[1][0] + M && s[1] >= x.box[0][1] - M && s[1] <= x.box[1][1] + M);
    return v && { v, to2: (q: P2): P2 => [v.centre[0] + (q[0] - v.at[0]) / v.scale, v.centre[1] + (q[1] - v.at[1]) / v.scale] };
  };

  /** A click while a section or a cut-away's depth is picked: a line of a view (a hole, a shaft), else the place itself. */
  function pickIn(e: React.MouseEvent, ln: Element | null) {
    const s = onSheet(e);
    if (!s || !a) return;
    const hit = inView(s);
    const id = ln?.getAttribute("data-view") ?? hit?.v.id;
    const v = a.views.find((x) => x.id === id);
    if (!v) return setNote("Click in a view");
    const at: P2 = [v.centre[0] + (s[0] - v.at[0]) / v.scale, v.centre[1] + (s[1] - v.at[1]) / v.scale];
    const pick: ViewPick = ln ? { line: Number(ln.getAttribute("data-line")), at, view: v.id } : { at, view: v.id };
    if (tool === "cutaway") return makeCutaway(pick);
    if (cut && cut.of === v.id) return makeSection({ to: pick });
    setCut({ of: v.id, pick, mark: s });
    setNote("Enter cuts there (upright, or along a shaft), V upright, H level; or click a second hole for a line through both");
  }

  function down(e: React.PointerEvent) {
    drew.current = false;
    if (e.button !== 0 || !(tool === "detail" || (tool === "cutaway" && !outline))) return;
    const s = onSheet(e);
    if (!s || !inView(s)) return setNote("Start in a view");
    e.preventDefault();
    box.current?.focus();
    e.currentTarget.setPointerCapture(e.pointerId);
    setDrag([s]);
  }
  function move(e: React.PointerEvent) {
    const s = drag && onSheet(e);
    if (s) setDrag(tool === "detail" ? [drag[0]!, s] : [...drag, s]);
  }
  function up() {
    if (!drag) return;
    drew.current = true;
    const from = inView(drag[0]!);
    setDrag(undefined);
    if (!from) return;
    const { v, to2 } = from;
    if (tool === "detail") {
      const r = drag[1] ? Math.hypot(drag[1][0] - drag[0]![0], drag[1][1] - drag[0]![1]) : 0;
      if (r < 1) return setNote("Drag outward from the middle to size the circle");
      // Started on a hole's middle: kept against the hole, so the detail follows it.
      const lines = [...(sheet.current?.querySelectorAll<SVGCircleElement>(`circle[data-view="${CSS.escape(v.id)}"][data-line]:not(.hit)`) ?? [])];
      const hole = lines.find((c) => Math.hypot(c.cx.baseVal.value - drag[0]![0], a!.sheet[1] - c.cy.baseVal.value - drag[0]![1]) < Math.min(1.5, r / 4));
      const at = to2(drag[0]!);
      return void change({ add: "detail", of: v.id, around: hole ? { line: Number(hole.getAttribute("data-line")), at } : { at }, radius: Math.round((r / v.scale) * 100) / 100 }, (x) => `Added ${nameOf(x)}: + and − change its scale`);
    }
    const loop = outlineOf(drag, 0.3);
    if (!loop) return setNote("That loop closes in nothing: draw round the place in one go");
    setOutline({ of: v.id, pts: loop.map(to2), mark: loop });
    setNote("Enter cuts to the part's middle, or click how deep: a hole or a line, in any view");
  }

  function click(e: React.MouseEvent) {
    const t = e.target as Element;
    if (drew.current) { drew.current = false; return; }
    if (tool === "detail" || (tool === "cutaway" && !outline)) return; // drawn by a drag
    if (tool === "section" || tool === "cutaway") return pickIn(e, t.closest("[data-line]"));
    const named = t.closest("[data-name], [data-broken]");
    if (named && !tool && !a?.harness) { setSel(undefined); setPicks([]); setView(named.getAttribute("data-broken") ?? named.getAttribute("data-name")!); return; }
    setView(undefined);
    const dim = t.closest("[data-dim]");
    if (dim && a && !a.harness) {
      const ok = a.dims.filter((x) => x.state === "ok");
      setSel(ok[Number(dim.getAttribute("data-dim"))]?.id);
      return;
    }
    const ln = t.closest("[data-line]");
    if (!ln || a?.harness) { setSel(undefined); return; }
    if (!tool) { setTool("dimension"); }
    const p: Pick = { view: ln.getAttribute("data-view")!, line: Number(ln.getAttribute("data-line")), circle: ln.tagName.toLowerCase() === "circle" || ln.tagName.toLowerCase() === "polyline" };
    const next = picks.length === 1 && picks[0]!.view === p.view ? [picks[0]!, p] : [p];
    setPicks(next);
    if (next.length === 2) {
      void call("niulang.drawing.dimension", { drawing: id, view: p.view, type: "linear", a: { line: next[0]!.line }, b: { line: next[1]!.line } }).then((r) => { setA(r); setNote(`Added ${r.added?.text} in the ${r.added?.view} view`); }, (er: Error) => setNote(er.message)).finally(() => setPicks([]));
    } else setNote(p.circle ? "A circle: Enter for its Ø, R for its radius, or click a second line for a distance" : "Click a second line in the same view");
  }

  function key(e: React.KeyboardEvent) {
    if ((e.target as HTMLElement).closest("input, textarea")) return;
    const k = e.key.toLowerCase();
    // Enter and R only mean Ø / R with a circle picked, Enter, V and H a cut being made, T, +, − and 0 a selected view; the window's other keys always.
    const means = (x: Key) =>
      x === "diameter" || x === "radius" ? tool === "dimension" && picks.length === 1
      : x === "apply" ? !!cut || !!outline
      : x === "vertical" || x === "horizontal" ? !!cut
      : x === "turn" || x === "larger" || x === "smaller" || x === "same" ? !tool && !!view
      : true;
    const hit = (Object.entries(KEYS) as [Key, string][]).find(([x, v]) => (v === k || (v === "delete" && k === "backspace") || (v === "+" && k === "=")) && means(x));
    if (!hit || e.ctrlKey || e.metaKey || e.altKey) return;
    e.preventDefault();
    e.stopPropagation();
    act.current(hit[0]);
  }

  const lost = a?.dims.filter((x) => x.state !== "ok") ?? [];
  return (
    <div className="nl-drawing" ref={box} tabIndex={0} onKeyDown={key} onFocus={() => setSituation(situation)} data-testid="drawing-window">
      {err && <div className="nl-error" role="alert"><span className="level-fail">✕</span> {err}</div>}
      <div className="nl-drawing-sheet" onWheel={(e) => { if (e.ctrlKey) { e.preventDefault(); setZoom((z) => Math.min(8, Math.max(0.5, z * (e.deltaY < 0 ? 1.1 : 1 / 1.1)))); } }}>
        {a && <div className="nl-drawing-stack" style={{ width: `${zoom * 100}%` }}><div ref={sheet} className={`nl-drawing-paper${tool ? " picking" : ""}${tool === "detail" || (tool === "cutaway" && !outline) ? " dragging" : ""}`} onClick={click} onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={() => setDrag(undefined)} dangerouslySetInnerHTML={{ __html: a.svg.replace(/ width="[\d.]+mm" height="[\d.]+mm"/, ' width="100%"') }} />
          {/* What is being drawn: a detail's circle, a cut-away's loop, where a section goes through. */}
          {(drag || outline || cut) && <svg className="nl-drawing-ghost" viewBox={`0 0 ${a.sheet[0]} ${a.sheet[1]}`} aria-hidden="true">
            <g transform={`translate(0 ${a.sheet[1]}) scale(1 -1)`}>
              {drag && tool === "detail" && drag[1] && <circle cx={drag[0]![0]} cy={drag[0]![1]} r={Math.hypot(drag[1][0] - drag[0]![0], drag[1][1] - drag[0]![1])} />}
              {drag && tool === "cutaway" && <polyline points={drag.map((p) => p.join(",")).join(" ")} />}
              {outline && <polygon points={outline.mark.map((p) => p.join(",")).join(" ")} />}
              {cut && <circle cx={cut.mark[0]} cy={cut.mark[1]} r={1.5} />}
            </g>
          </svg>}</div>}
      </div>
      <div className="nl-drawing-info muted" data-testid="drawing-info">
        {note ?? a?.text}
        {lost.length > 0 && <span className="level-warn"> Lost: {lost.map((d) => `${d.id} (${d.why})`).join("; ")}</span>}
      </div>
      <div className="nl-key-strip" data-testid="drawing-strip"><KeyStrip situation={situation} label={tool === "dimension" ? `Dimension${picks.length ? `: ${picks.length} picked` : ""}` : tool ? { section: "Section", detail: "Detail", cutaway: "Cut away" }[tool] : view ? (viewOf()?.title ?? "Cut-away") : "Drawing"} /></div>
    </div>
  );
}
