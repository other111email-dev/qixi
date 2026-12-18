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
import type { DrawingAnswer } from "@niulang/core";
import { useNiulang } from "./state.tsx";

/** The window's own keys (not rebindable yet: listed in the hotkey index through the commands below). */
const KEYS = { dimension: "m", diameter: "enter", radius: "r", remove: "delete", svg: "s", pdf: "p", dxf: "x", fit: "f", done: "escape" } as const;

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
  const [tool, setTool] = useState<"dimension" | undefined>();
  const [picks, setPicks] = useState<Pick[]>([]);
  const [sel, setSel] = useState<string>();
  const [note, setNote] = useState<string>();
  const [zoom, setZoom] = useState(1);
  const box = useRef<HTMLDivElement>(null);
  const sheet = useRef<HTMLDivElement>(null);
  const call = s.client.call.bind(s.client);

  const load = () => call("niulang.drawing.get", { drawing: id }).then((r) => { setA(r); setErr(undefined); onTitle(`Drawing · ${r.drawing.title}`); }, (e: Error) => setErr(e.message));
  useEffect(() => { void load(); }, [id]);
  // The part or the drawing changed (the agent, another window, a feature edit): read it again.
  useEffect(() => s.client.on("kbChanged", (c) => { if (c.paths.some((p) => p.includes("/views/3d/") || p.includes("/views/drawing/") || p.includes("/views/assembly/") || p.includes("/views/schematic/") || p.endsWith("drawings.json") || p.includes("/mechanical/") || p.endsWith(".step"))) void load(); }), [id]);

  const situation = tool ? "niulang.drawing.dim" : "niulang.drawing";
  const act = useRef<(k: keyof typeof KEYS) => void>(() => undefined);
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
    if (a.harness && (k === "dimension" || k === "remove")) return; // a harness's lengths are the route's
    if (k === "dimension") { setTool((t) => (t ? undefined : "dimension")); setPicks([]); setNote(undefined); }
    else if (k === "done") { setTool(undefined); setPicks([]); setSel(undefined); }
    else if ((k === "diameter" || k === "radius") && tool && picks.length === 1) void dimension({ drawing: id, view: picks[0]!.view, type: k, a: { line: picks[0]!.line } });
    else if (k === "remove" && sel) { void dimension({ drawing: id, remove: sel }); setSel(undefined); }
    else if (k === "svg" || k === "pdf" || k === "dxf") void s.run(`Writing ${k.toUpperCase()}…`, async () => setNote((await call("niulang.drawing.export", { drawing: id, format: k })).text));
    else if (k === "fit") setZoom(1);
  };

  const defs = useMemo<CommandDef[]>(() => {
    const d = (k: keyof typeof KEYS, title: string, short: string, strip: string[], extra: Partial<CommandDef> = {}): CommandDef => ({ id: `drawing.${k}`, title, short, where: "Drawing", key: KEYS[k], strip, run: () => act.current(k), ...extra });
    return [
      d("dimension", "Dimension: click two lines (faces seen edge-on, a hole's outline) for the distance; a circle then Enter for its Ø", "Dimension", ["niulang.drawing", "niulang.drawing.dim"], { words: ["dimension", "measure", "distance", "diameter"], active: () => tool === "dimension", disabled: () => (a?.harness ? "A harness drawing's lengths come dimensioned from the route" : false) }),
      d("diameter", "Ø of the circle clicked", "Ø", ["niulang.drawing.dim"], { disabled: () => (picks.length === 1 && picks[0]!.circle ? false : "Click a circle first") }),
      d("radius", "Radius of the circle clicked", "R", ["niulang.drawing.dim"], { disabled: () => (picks.length === 1 && picks[0]!.circle ? false : "Click a circle first") }),
      d("remove", "Remove the selected dimension", "Remove", ["niulang.drawing"], { disabled: () => (sel ? false : "Click a dimension's number first") }),
      d("pdf", "Export PDF (next to the part)", "PDF", ["niulang.drawing"], { words: ["print", "export"] }),
      d("dxf", "Export DXF (R12, mm; for CAD and laser cutting)", "DXF", ["niulang.drawing"], { words: ["export", "laser", "cad"] }),
      d("svg", "Export SVG", "SVG", ["niulang.drawing"], { words: ["export"] }),
      d("fit", "Fit the sheet in the window", "Fit", ["niulang.drawing"]),
      d("done", "Done: leave the tool", "Done", ["niulang.drawing.dim"]),
    ];
  }, [tool, picks, sel, a?.harness]);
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
  }, [picks, sel, a]);

  function click(e: React.MouseEvent) {
    const t = e.target as Element;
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
    const hit = (Object.entries(KEYS) as [keyof typeof KEYS, string][]).find(([, v]) => v === k || (v === "delete" && k === "backspace"));
    if (!hit || e.ctrlKey || e.metaKey || e.altKey) return;
    // Enter and R only mean Ø / R with a circle picked; the window's other keys always.
    if ((hit[0] === "diameter" || hit[0] === "radius") && !(tool && picks.length === 1)) return;
    e.preventDefault();
    e.stopPropagation();
    act.current(hit[0]);
  }

  const lost = a?.dims.filter((x) => x.state !== "ok") ?? [];
  return (
    <div className="nl-drawing" ref={box} tabIndex={0} onKeyDown={key} onFocus={() => setSituation(situation)} data-testid="drawing-window">
      {err && <div className="nl-error" role="alert"><span className="level-fail">✕</span> {err}</div>}
      <div className="nl-drawing-sheet" onWheel={(e) => { if (e.ctrlKey) { e.preventDefault(); setZoom((z) => Math.min(8, Math.max(0.5, z * (e.deltaY < 0 ? 1.1 : 1 / 1.1)))); } }}>
        {a && <div ref={sheet} className={`nl-drawing-paper${tool ? " picking" : ""}`} style={{ width: `${zoom * 100}%` }} onClick={click} dangerouslySetInnerHTML={{ __html: a.svg.replace(/ width="[\d.]+mm" height="[\d.]+mm"/, ' width="100%"') }} />}
      </div>
      <div className="nl-drawing-info muted" data-testid="drawing-info">
        {note ?? a?.text}
        {lost.length > 0 && <span className="level-warn"> Lost: {lost.map((d) => `${d.id} (${d.why})`).join("; ")}</span>}
      </div>
      <div className="nl-key-strip" data-testid="drawing-strip"><KeyStrip situation={situation} label={tool ? `Dimension${picks.length ? `: ${picks.length} picked` : ""}` : "Drawing"} /></div>
    </div>
  );
}
