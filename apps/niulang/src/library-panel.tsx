/**
 * Niulang's Library window (Niulang D0130, D0131, D0134; batch 17 item 15, batch 18 item 2): the shared library
 * browser in the same frame as Zhinü's (@qixi/workbench LibraryBrowser / LibraryFrame: search, Library · Category ·
 * Cell · View, then inputs → output → card filling the window, Zhinü D0376 / D0382) over the libraries with 3D parts
 * (the built-in standard hardware first), the output a 3D preview of the part for the inputs, and **Place**: the
 * part built by the engine and added to the open assembly, beside its parts (niulang.library.place), or to a
 * new assembly when a part (not an assembly) is open.
 *
 * The preview is drawn from the generator's recipe (pads and pockets of circles and hexagons) with three.js, at
 * once and with no engine; Place builds the real solid with OCCT, the same recipe as a feature tree.
 */
import { LibraryBrowser, type LibraryViewDef, maskedPlaceNote, savingPrefs, viewCubeShown } from "@qixi/workbench";
import { BLACK_OXIDE_TINT, type CellOutput, keyDims, type LibraryCell, MACHINE_PART_GENERATOR_ID, matesText, MATERIAL_TINT, pathPoints, type Profile, type RecipeHelix, type SolidRecipe } from "@zhinu/core";
import { useEffect, useRef, useState } from "react";
import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import { nearestSnap, type SnapPoint } from "@niulang/core";
import { decodeStepMesh, meshMagic, readStep } from "@qixi/step";
import { useNiulang } from "./state.tsx";
import { ViewCube, viewDir } from "@qixi/view3d/view-cube";

/** A profile's corner points (a hexagon's, a rectangle's), on its `at`; where an outline's pieces meet (teeth); none for a circle. */
function cornersOf(p: Profile): [number, number][] {
  if ("path" in p) return p.path.segs.map((s) => s.to);
  const [cx, cy] = p.at ?? [0, 0];
  if ("circle" in p) return [];
  if ("rect" in p) {
    const [w, h] = p.rect;
    return [[cx - w / 2, cy - h / 2], [cx + w / 2, cy - h / 2], [cx + w / 2, cy + h / 2], [cx - w / 2, cy + h / 2]];
  }
  const R = p.hex / Math.sqrt(3);
  return Array.from({ length: 6 }, (_, i) => [cx + R * Math.cos((Math.PI / 3) * i), cy + R * Math.sin((Math.PI / 3) * i)] as [number, number]);
}

function shapeOf(p: Profile): THREE.Shape | THREE.Path {
  const s = new THREE.Shape();
  if ("circle" in p) {
    const [cx, cy] = p.at ?? [0, 0];
    s.absarc(cx, cy, p.circle / 2, 0, Math.PI * 2, false);
    return s;
  }
  const pts = "path" in p ? pathPoints(p.path) : cornersOf(p);
  pts.forEach(([x, y], i) => (i ? s.lineTo(x, y) : s.moveTo(x, y)));
  s.lineTo(pts[0]![0], pts[0]![1]);
  return s;
}

/** A sweep's helix as three.js draws a tube along it. */
class Helix extends THREE.Curve<THREE.Vector3> {
  private readonly at: number;
  private readonly length: number;
  private readonly h: RecipeHelix;
  constructor(at: number, length: number, h: RecipeHelix) {
    super();
    this.at = at;
    this.length = length;
    this.h = h;
  }
  override getPoint(t: number): THREE.Vector3 {
    const a = (this.h.start * Math.PI) / 180 + (this.h.leftHanded ? -1 : 1) * 2 * Math.PI * ((this.length * t) / this.h.pitch);
    return new THREE.Vector3(this.h.radius * Math.cos(a), this.h.radius * Math.sin(a), this.at + this.length * t);
  }
}

/** The recipe as meshes: pads solid, pockets drawn as dark insets on the face they cut. */
function recipeGroup(r: SolidRecipe, colour: string): THREE.Group {
  const g = new THREE.Group();
  const solid = new THREE.MeshStandardMaterial({ color: colour, metalness: 0.55, roughness: 0.4 });
  const cut = new THREE.MeshStandardMaterial({ color: "#1d1712", metalness: 0.1, roughness: 0.9, polygonOffset: true, polygonOffsetFactor: -2 });
  // A step's own colour (Niulang D0230: a connector's plastic, its brass pins), less metallic for plastic.
  const tinted = new Map<string, THREE.MeshStandardMaterial>();
  const matOf = (t: string, metal: boolean) => tinted.get(t) ?? (tinted.set(t, new THREE.MeshStandardMaterial({ color: t, metalness: metal ? 0.6 : 0.05, roughness: metal ? 0.35 : 0.7 })), tinted.get(t)!);
  // A spring's ground ends (Niulang 0244): the wire is cut off flat at the part's bottom and top.
  const flat = r.steps.some((s) => s.op === "sweep") && r.steps.some((s) => s.op === "pocket");
  for (const s of r.steps) {
    if (s.op === "sweep") {
      const wire = s.profiles[0];
      const m = solid.clone();
      if (flat) Object.assign(m, { side: THREE.DoubleSide, clippingPlanes: [new THREE.Plane(new THREE.Vector3(0, 0, 1), -r.zMin), new THREE.Plane(new THREE.Vector3(0, 0, -1), r.zMax)] });
      if (wire && "circle" in wire && s.helix) g.add(new THREE.Mesh(new THREE.TubeGeometry(new Helix(s.at, s.length, s.helix), Math.ceil((s.length / s.helix.pitch) * 48), wire.circle / 2, 16), m));
      continue;
    }
    if (flat) continue;
    // An islands step (a header's pins, a housing's cavities): every profile its own outline; else the first is the outline, the rest holes.
    const shapes = s.islands ? s.profiles.map((p) => shapeOf(p) as THREE.Shape) : (() => {
      const [outer, ...holes] = s.profiles;
      if (!outer) return [];
      const shape = shapeOf(outer) as THREE.Shape;
      for (const h of holes) shape.holes.push(shapeOf(h) as THREE.Path);
      return [shape];
    })();
    if (!shapes.length) continue;
    const depth = s.op === "pad" ? s.length : Math.min(s.length, 0.05);
    const geo = new THREE.ExtrudeGeometry(shapes, { depth, bevelEnabled: false, curveSegments: 40 });
    const z0 = s.op === "pad" ? (s.dir === 1 ? s.at : s.at - s.length) : s.at - depth + 0.001;
    geo.translate(0, 0, z0);
    g.add(new THREE.Mesh(geo, s.op === "pad" ? (s.tint ? matOf(s.tint, s.title === "Pins") : solid) : cut));
  }
  return g;
}

/**
 * Where Measure snaps in the preview (batch 19 item 1, Niulang D0141): each step's circles (centre and four rim
 * points) and hexagons (centre and corners) at both its ends, from the recipe, as the main view's Measure snaps to
 * corners, edge middles and hole centres (`nearestSnap`, the same radius).
 */
function recipeSnaps(r: SolidRecipe): SnapPoint[] {
  const out: SnapPoint[] = [];
  for (const st of r.steps) {
    if (st.op === "sweep") {
      // A coil's ends on the axis: what a spring is measured by is its length.
      for (const z of [st.at, st.at + st.length]) out.push({ at: [0, 0, z], what: "centre" });
      continue;
    }
    const z0 = st.op === "pad" ? (st.dir === 1 ? st.at : st.at - st.length) : st.at - st.length;
    for (const z of [z0, z0 + st.length]) {
      for (const p of st.profiles) {
        const [cx, cy] = p.at ?? [0, 0];
        out.push({ at: [cx, cy, z], what: "centre" });
        if ("circle" in p) for (const [x, y] of [[1, 0], [-1, 0], [0, 1], [0, -1]] as const) out.push({ at: [cx + (x * p.circle) / 2, cy + (y * p.circle) / 2, z], what: "middle" });
        else for (const [x, y] of cornersOf(p)) out.push({ at: [x, y, z], what: "corner" });
      }
    }
  }
  return out;
}

/**
 * A small 3D view of a recipe (orbit to turn it). Batch 19 item 1 (Niulang D0141): its key dimensions drawn on the
 * model point to point, like measurements (keyDims, from the generator), shown / hidden with the bar's "dims" or X
 * while the pointer is in the pane; F fits (homes) the view; the main view's cube (view-cube.ts) turns it. The bar
 * and the cube show only with the pointer in the pane.
 */
function RecipePreview({ recipe }: { recipe: SolidRecipe }) {
  const host = useRef<HTMLDivElement>(null);
  // Remembered per person (prefs.libraryDims, Niulang D0141), on by default.
  const { client } = useNiulang();
  const [dims, setDims] = useState(true);
  useEffect(() => {
    let live = true;
    client.call("prefs.get", {}).then((p) => live && setDims(p.libraryDims !== false), () => undefined);
    const off = client.on("prefs", (p) => setDims(p.libraryDims !== false));
    return () => ((live = false), off());
  }, [client]);
  const api = useRef<{ home: () => void; dims: (on: boolean) => void; redraw: () => void; measure: (on: boolean) => void } | null>(null);
  const [measuring, setMeasuring] = useState(false);
  const measuringRef = useRef(false);
  measuringRef.current = measuring;
  useEffect(() => api.current?.measure(measuring), [measuring]);
  const inside = useRef(false);
  const dimsRef = useRef(dims);
  dimsRef.current = dims;
  const toggleDims = () => {
    const next = !dimsRef.current;
    setDims(next);
    void savingPrefs({ libraryDims: next }, client.call("prefs.set", { prefs: { libraryDims: next } }));
  };
  useEffect(() => api.current?.dims(dims), [dims]);
  useEffect(() => {
    const el = host.current;
    if (!el) return;
    const css = getComputedStyle(el); // Niulang's colours, whatever the window around it wears (`data-palette`, Q0086)
    const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, preserveDrawingBuffer: true });
    renderer.setPixelRatio(window.devicePixelRatio);
    renderer.localClippingEnabled = true; // a spring's ground ends
    el.prepend(renderer.domElement);
    const scene = new THREE.Scene();
    scene.add(new THREE.HemisphereLight(0xffffff, 0x444444, 1.6));
    const sun = new THREE.DirectionalLight(0xffffff, 1.4);
    sun.position.set(30, -40, 60);
    scene.add(sun);
    // Tinted by material (Niulang D0135): steel grey, stainless lighter, brass yellow, nylon white; black oxide dark.
    const tint = recipe.finish === "black oxide" ? BLACK_OXIDE_TINT : recipe.material ? MATERIAL_TINT[recipe.material] : undefined;
    const part = recipeGroup(recipe, tint ?? (css.getPropertyValue("--accent-blue").trim() || "#b8a58f"));
    scene.add(part);
    // Key dimensions as measurement lines with a dot at each end and their words beside them.
    const accent = css.getPropertyValue("--accent").trim() || "#d06a3a";
    const kd = keyDims(recipe);
    const dimGroup = new THREE.Group();
    const lineMat = new THREE.LineBasicMaterial({ color: accent, depthTest: false, transparent: true });
    const dotMat = new THREE.PointsMaterial({ color: accent, size: 6, sizeAttenuation: false, depthTest: false, transparent: true });
    for (const k of kd) {
      const g = new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(...k.from), new THREE.Vector3(...k.to)]);
      dimGroup.add(new THREE.Line(g, lineMat), new THREE.Points(g, dotMat));
    }
    dimGroup.renderOrder = 10;
    scene.add(dimGroup);
    const labels = kd.map((k) => {
      const d = document.createElement("div");
      d.className = "libview-dim";
      d.textContent = `${k.name} ${Math.round(k.value * 100) / 100} mm`;
      el.appendChild(d);
      return d;
    });
    // Sized and centred on the whole part (a connector's pins run along +x from the origin, Niulang D0230).
    const xy = recipe.steps.flatMap((s) => s.profiles.flatMap((p): [number, number][] => { if (s.helix && "circle" in p) { const o = s.helix.radius + p.circle / 2; return [[-o, -o], [o, o]]; } const [cx, cy] = p.at ?? [0, 0]; if ("circle" in p) return [[cx - p.circle / 2, cy - p.circle / 2], [cx + p.circle / 2, cy + p.circle / 2]]; return cornersOf(p); }));
    const xs = xy.map((q) => q[0]), ys = xy.map((q) => q[1]);
    const size = Math.max(recipe.zMax - recipe.zMin, Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys));
    const centre = new THREE.Vector3((Math.max(...xs) + Math.min(...xs)) / 2, (Math.max(...ys) + Math.min(...ys)) / 2, (recipe.zMax + recipe.zMin) / 2);
    const camera = new THREE.PerspectiveCamera(35, 1, Math.min(0.1, size / 100), Math.max(1000, size * 20));
    camera.up.set(0, 0, 1);
    const controls = new OrbitControls(camera, renderer.domElement);
    const home = () => {
      camera.position.copy(centre).add(new THREE.Vector3(1.6, -2.2, 1.1).multiplyScalar(size));
      controls.target.copy(centre);
      controls.update();
      draw();
    };
    // The main view's cube (Niulang D0140, D0141): shown only with the pointer in the pane; a click looks from there.
    const cube = new ViewCube(window);
    const dist = () => camera.position.distanceTo(controls.target);
    const draw = () => {
      renderer.render(scene, camera);
      cube.shown = viewCubeShown();
      if (inside.current) cube.draw(renderer, camera, controls.target, el.clientWidth || 1, el.clientHeight || 1);
      const w = el.clientWidth, h = el.clientHeight;
      kd.forEach((k, i) => {
        const p = new THREE.Vector3(...k.from).add(new THREE.Vector3(...k.to)).multiplyScalar(0.5).project(camera);
        const l = labels[i]!;
        l.style.display = dimGroup.visible ? "" : "none";
        l.style.left = `${((p.x + 1) / 2) * w}px`;
        l.style.top = `${((1 - p.y) / 2) * h}px`;
      });
    };
    let fitted = false;
    const fit = () => {
      if (fitted && !el.clientWidth) return; // behind another tab: it stays as it is
      fitted = true;
      const w = el.clientWidth || 300, h = el.clientHeight || 220;
      renderer.setSize(w, h, false);
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      draw();
    };
    // Measure (M): two snap points, the distance between them drawn like a measurement; nothing is kept.
    const snaps = recipeSnaps(recipe);
    let measureOn = false;
    let first: SnapPoint | undefined;
    const mGroup = new THREE.Group();
    mGroup.renderOrder = 11;
    scene.add(mGroup);
    const mLabel = document.createElement("div");
    mLabel.className = "libview-dim libview-measure";
    mLabel.style.display = "none";
    el.appendChild(mLabel);
    const clearMeasure = () => {
      first = undefined;
      for (const c of [...mGroup.children]) (mGroup.remove(c), (c as THREE.Line).geometry?.dispose());
      mLabel.style.display = "none";
      delete el.dataset["measure"];
    };
    const project = (p: readonly number[]) => {
      const v = new THREE.Vector3(p[0], p[1], p[2]).project(camera);
      return v.z > 1 ? undefined : { x: ((v.x + 1) / 2) * el.clientWidth, y: ((1 - v.y) / 2) * el.clientHeight };
    };
    const drawMeasure = (a: SnapPoint, b?: SnapPoint) => {
      for (const c of [...mGroup.children]) (mGroup.remove(c), (c as THREE.Line).geometry?.dispose());
      const pts = [new THREE.Vector3(...a.at), ...(b ? [new THREE.Vector3(...b.at)] : [])];
      const g = new THREE.BufferGeometry().setFromPoints(pts);
      mGroup.add(new THREE.Points(g, dotMat));
      if (b) {
        mGroup.add(new THREE.Line(g, lineMat));
        const d = Math.hypot(b.at[0] - a.at[0], b.at[1] - a.at[1], b.at[2] - a.at[2]);
        mLabel.textContent = `${Math.round(d * 100) / 100} mm`;
        mLabel.style.display = "";
        el.dataset["measure"] = d.toFixed(2);
      }
      draw();
    };
    const placeLabel = () => {
      if (mLabel.style.display === "none" || mGroup.children.length < 2) return;
      const pos = (mGroup.children[0] as THREE.Points).geometry.getAttribute("position");
      const m = project([(pos.getX(0) + pos.getX(1)) / 2, (pos.getY(0) + pos.getY(1)) / 2, (pos.getZ(0) + pos.getZ(1)) / 2]);
      if (m) (mLabel.style.left = `${m.x}px`), (mLabel.style.top = `${m.y}px`);
    };
    controls.addEventListener("change", placeLabel);
    // For tests and tools: where a model point is on screen (css px in the pane), as the board view's partsIn3d.
    (el as HTMLDivElement & { screenOf?: (p: number[]) => { x: number; y: number } | undefined }).screenOf = project;
    const pxOf = (e: PointerEvent) => {
      const r = renderer.domElement.getBoundingClientRect();
      return { x: e.clientX - r.left, y: e.clientY - r.top };
    };
    let down: { x: number; y: number } | undefined;
    const onDown = (e: PointerEvent) => (down = { x: e.clientX, y: e.clientY });
    const onMove = (e: PointerEvent) => {
      const t = cube.contains(pxOf(e), el.clientHeight) ? cube.pick(pxOf(e), el.clientHeight, camera, controls.target) : undefined;
      if (cube.setHot(t?.key)) draw();
    };
    const onUp = (e: PointerEvent) => {
      const click = down && Math.hypot(e.clientX - down.x, e.clientY - down.y) < 4;
      down = undefined;
      if (click && measureOn && !cube.contains(pxOf(e), el.clientHeight)) {
        const s = nearestSnap(snaps, pxOf(e), project);
        if (!s) return;
        if (!first || mGroup.children.length > 1) {
          first = s;
          mLabel.style.display = "none";
          delete el.dataset["measure"];
          drawMeasure(s);
        } else {
          drawMeasure(first, s);
          placeLabel();
        }
        return;
      }
      if (!click || !cube.contains(pxOf(e), el.clientHeight)) return;
      const t = cube.pick(pxOf(e), el.clientHeight, camera, controls.target);
      if (!t) return;
      const d = viewDir(t.dir);
      camera.position.copy(controls.target).add(new THREE.Vector3(...d).multiplyScalar(dist()));
      camera.up.set(0, 0, 1);
      controls.update();
      el.dataset["view"] = t.key;
      draw();
    };
    renderer.domElement.addEventListener("pointerdown", onDown);
    renderer.domElement.addEventListener("pointermove", onMove);
    renderer.domElement.addEventListener("pointerup", onUp);
    api.current = {
      measure: (on) => {
        measureOn = on;
        el.dataset["measuring"] = on ? "on" : "off";
        if (!on) clearMeasure();
        draw();
      },
      redraw: draw,
      home,
      dims: (on) => {
        dimGroup.visible = on;
        el.dataset["dims"] = on ? "on" : "off";
        draw();
      },
    };
    dimGroup.visible = dimsRef.current;
    el.dataset["dims"] = dimGroup.visible ? "on" : "off";
    el.dataset["dimList"] = kd.map((k) => `${k.name}=${k.value}`).join(";");
    controls.addEventListener("change", draw);
    const ro = new ResizeObserver(fit);
    ro.observe(el);
    home();
    fit();
    el.dataset["state"] = "ready";
    return () => {
      api.current = null;
      renderer.domElement.removeEventListener("pointerdown", onDown);
      renderer.domElement.removeEventListener("pointermove", onMove);
      renderer.domElement.removeEventListener("pointerup", onUp);
      cube.dispose();
      controls.removeEventListener("change", placeLabel);
      mLabel.remove();
      ro.disconnect();
      controls.dispose();
      renderer.dispose();
      part.traverse((o) => (o as THREE.Mesh).geometry?.dispose());
      dimGroup.traverse((o) => (o as THREE.Line).geometry?.dispose());
      for (const l of labels) l.remove();
      renderer.domElement.remove();
      delete el.dataset["state"];
    };
  }, [recipe]);
  // Keys while the pointer is in the pane: F fits / homes, X shows / hides the dims (X is clash check in assemblies).
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!inside.current || e.ctrlKey || e.metaKey || e.altKey || (e.target as HTMLElement | null)?.closest?.("input, textarea, select, [contenteditable]")) return;
      const k = e.key.toLowerCase();
      if (k === "f") api.current?.home();
      else if (k === "x") toggleDims();
      else if (k === "m") setMeasuring((m) => !m);
      else if (k === "escape" && measuringRef.current) setMeasuring(false);
      else return;
      e.preventDefault();
      e.stopPropagation();
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, []);
  return (
    <div className="libview-3d" ref={host} data-palette="niulang" role="img" aria-label={`3D preview of ${recipe.title}`} data-recipe={recipe.id} data-material={recipe.material ?? "not set"} onPointerEnter={() => ((inside.current = true), api.current?.redraw())} onPointerLeave={() => ((inside.current = false), api.current?.redraw())} onDoubleClick={() => api.current?.home()}>
      <div className="libview-3d-bar" role="toolbar" aria-label="Preview">
        <button type="button" className="mini" onClick={() => api.current?.home()} title="Fit the view (F)">F fit</button>
        <button type="button" className={`chip${measuring ? " on" : ""}`} aria-pressed={measuring} onClick={() => setMeasuring((m) => !m)} title="Measure between two points: corners, rims, centres (M); not kept">M measure</button>
        <button type="button" className={`chip${dims ? " on" : ""}`} aria-pressed={dims} onClick={toggleDims} title="Show or hide the key dimensions (X)">dims</button>
      </div>
    </div>
  );
}

/** Niulang's views of a library cell, the 3D model first (Niulang D0134). Drawing: a cell whose source is a drawing. */
export const NIULANG_LIBRARY_VIEWS: LibraryViewDef[] = [
  { id: "model3d", label: "3D model", title: "The part in 3D, made for these inputs (orbit to turn it)", has: (c) => !!c.views.model3d },
  { id: "drawing", label: "Drawing", title: "The maker's drawing", has: (c) => c.source?.kind === "drawing" && !!c.source.ref },
  { id: "datasheet", label: "Datasheet", title: "The datasheet", has: (c) => !!c.datasheet },
  { id: "sourcing", label: "Sourcing", title: "Manufacturer, MPN and distributors", has: (c) => !!(c.sourcing?.mpn || c.sourcing?.lcsc) },
];

/** The output pane for a view other than the 3D model: what there is, in words, or that there is none. */
function OtherView({ cell, view }: { cell: LibraryCell; view: string }) {
  if (view === "drawing") return cell.source?.kind === "drawing" && cell.source.ref ? <div className="libview-empty">Drawing: {cell.source.ref}</div> : <div className="muted libview-empty">No drawing: the part is generated from {cell.source?.ref ?? "its standard"}.</div>;
  if (view === "datasheet") return cell.datasheet ? <div className="libview-empty"><div className="libview-caption">{cell.datasheet}</div></div> : <div className="muted libview-empty">No datasheet: {cell.source?.kind === "standard" ? `the standard (${cell.source.ref}) gives the dimensions.` : "none stored."}</div>;
  if (cell.sourcing) return (
    <dl className="libview-dl">
      {cell.sourcing.manufacturer && <div><dt>Manufacturer</dt><dd>{cell.sourcing.manufacturer}</dd></div>}
      {cell.sourcing.mpn && <div><dt>MPN</dt><dd>{cell.sourcing.mpn}</dd></div>}
    </dl>
  );
  if (cell.views.model3d?.generator?.id === "qixi.connectors") return <div className="muted libview-empty">Bought by the part number the 3D model's card names for these inputs ({cell.source?.ref ?? "the maker"}).</div>;
  if (cell.views.model3d?.generator?.id === MACHINE_PART_GENERATOR_ID) return <div className="muted libview-empty">No sourcing: a part to make, or to match with a catalogue's by its numbers ({cell.source?.ref}).</div>;
  return <div className="muted libview-empty">No sourcing: standard hardware is bought by its standard, size and class (any maker).</div>;
}

/**
 * A stored STEP in 3D (Niulang D0216): a knowledge base cell's model, or its feature tree's preview at the defaults,
 * read through the session (`footprint.model`, a workspace path) with occt-import-js; orbit to turn it.
 */
function StepPreview({ file }: { file: string }) {
  const host = useRef<HTMLDivElement>(null);
  const { client } = useNiulang();
  const [state, setState] = useState<"loading" | "ready" | string>("loading");
  useEffect(() => {
    const el = host.current;
    if (!el) return;
    let live = true;
    let stop = () => {};
    setState("loading");
    void (async () => {
      try {
        // Its mesh, made on the server (batch 41 m1); a STEP only when the server couldn't mesh it.
        const r = await client.call("footprint.model", { path: file, mesh: true });
        if (!r.found) throw new Error(r.reason);
        const bin = atob(r.mesh ?? r.base64 ?? "");
        const bytes = Uint8Array.from(bin, (c) => c.charCodeAt(0));
        const step = meshMagic(bytes) ? decodeStepMesh(bytes).result : await readStep(bytes);
        if (!live) return;
        const css = getComputedStyle(el);
        const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, preserveDrawingBuffer: true });
        renderer.setPixelRatio(window.devicePixelRatio);
        el.prepend(renderer.domElement);
        const scene = new THREE.Scene();
        scene.add(new THREE.HemisphereLight(0xffffff, 0x444444, 1.6));
        const sun = new THREE.DirectionalLight(0xffffff, 1.4);
        sun.position.set(30, -40, 60);
        scene.add(sun);
        const mat = new THREE.MeshStandardMaterial({ color: css.getPropertyValue("--accent-blue").trim() || "#b8a58f", metalness: 0.3, roughness: 0.6 });
        const group = new THREE.Group();
        for (const m of step.meshes) {
          const g = new THREE.BufferGeometry();
          g.setAttribute("position", new THREE.Float32BufferAttribute(Array.from(m.attributes.position.array), 3));
          if (m.attributes.normal) g.setAttribute("normal", new THREE.Float32BufferAttribute(Array.from(m.attributes.normal.array), 3));
          g.setIndex(Array.from(m.index.array));
          if (!m.attributes.normal) g.computeVertexNormals();
          group.add(new THREE.Mesh(g, mat));
        }
        scene.add(group);
        const box = new THREE.Box3().setFromObject(group);
        const centre = box.getCenter(new THREE.Vector3());
        const size = Math.max(1, box.getSize(new THREE.Vector3()).length());
        const camera = new THREE.PerspectiveCamera(35, 1, size / 100, size * 20);
        camera.up.set(0, 0, 1);
        camera.position.copy(centre).add(new THREE.Vector3(1, -1.4, 1).normalize().multiplyScalar(size * 1.6));
        const controls = new OrbitControls(camera, renderer.domElement);
        controls.target.copy(centre);
        const draw = () => renderer.render(scene, camera);
        let fitted = false;
        const fit = () => {
          if (fitted && !el.clientWidth) return; // behind another tab: it stays as it is
          fitted = true;
          const w = el.clientWidth || 300, h = el.clientHeight || 220;
          renderer.setSize(w, h);
          camera.aspect = w / h;
          camera.updateProjectionMatrix();
          draw();
        };
        controls.addEventListener("change", draw);
        const ro = new ResizeObserver(fit);
        ro.observe(el);
        fit();
        setState("ready");
        stop = () => {
          ro.disconnect();
          controls.dispose();
          group.traverse((o) => (o as THREE.Mesh).geometry?.dispose());
          mat.dispose();
          renderer.dispose();
          renderer.domElement.remove();
        };
      } catch (e) {
        if (live) setState((e as Error).message);
      }
    })();
    return () => ((live = false), stop());
  }, [client, file]);
  return (
    <div ref={host} className="libview-3d" data-palette="niulang" data-step={file} data-state={state === "loading" || state === "ready" ? state : "error"}>
      {state !== "loading" && state !== "ready" && <div className="fp-warn libview-empty">{state}</div>}
    </div>
  );
}

function Output({ out }: { out: CellOutput | undefined }) {
  const m = out?.model3d;
  if (!out) return <div className="muted libview-empty">…</div>;
  if (!m) return <div className="muted libview-empty">{out.check.ok ? "No 3D model for this cell." : "Pick inputs that are a point of the domain to see the part."}</div>;
  if (m.source === "error") return <div className="fp-warn libview-empty">{m.error}</div>;
  if (m.source === "stored") {
    const at = m.at ? Object.entries(m.at).map(([k, v]) => `${k} ${v}`).join(", ") : "";
    const asked = Object.entries(out.inputs).map(([k, v]) => `${k} ${v}`).join(", ");
    return (
      <figure className="libview-box" aria-label="3D preview">
        <StepPreview file={m.file} />
        <figcaption className="libview-caption">
          {m.preview ? <>r{m.revision} · {m.generator}: preview at {at || "its defaults"}{asked && asked !== at ? <>; Place builds it for {asked}</> : null}</> : <>r{m.revision} · the stored STEP</>}
        </figcaption>
      </figure>
    );
  }
  const r = m.recipe;
  return (
    <figure className="libview-box" aria-label="3D preview">
      <RecipePreview recipe={r} />
      <figcaption className="libview-caption">
        <b>{r.title}</b> · generated: {m.generator} v{m.version} · {m.cached ? "from the cache" : "made now"}
        {r.threads.length > 0 && <> · thread cosmetic ({r.threads.map((t) => `M${t.d} × ${t.length} mm`).join(", ")})</>}
        {r.about && <><br /><span data-about>{r.about}</span></>}
        {r.connector && <><br /><span data-mates>{matesText(r.connector)}</span><br /><span className="muted">Board-side numbers: {r.connector.measured}. FITTED: {r.connector.fitted.join("; ")}.</span></>}
      </figcaption>
    </figure>
  );
}

export function LibraryPanel() {
  const s = useNiulang();
  const asm = s.model?.kind === "assembly" ? s.model : undefined;
  const [newTitle, setNewTitle] = useState("");
  const [said, setSaid] = useState<string>();
  return (
    <div className="nl-library">
      <LibraryBrowser
        client={s.client as never}
        filter={(l) => !!l.mechanical}
        views={NIULANG_LIBRARY_VIEWS}
        searchHint="Search every library: M3, socket head, gear, spring, ISO 7089…"
        output={(cell, out, _p, view) => (view === "model3d" ? <Output out={out} /> : <figure className="libview-box" aria-label={NIULANG_LIBRARY_VIEWS.find((v) => v.id === view)?.label}><OtherView cell={cell} view={view} /></figure>)}
        actions={(cell, point, out, inputs, masks) => {
          const ok = !!point?.check.ok && (out?.model3d?.source === "generated" || out?.model3d?.source === "stored");
          // A knowledge base cell (Niulang D0216) is placed from its library; the standard hardware's needs none.
          const lib = out?.model3d?.source === "stored" ? out.model3d.file.split("/")[1] : undefined;
          const place = () => void s.run("Placing…", async () => {
            const r = await s.call("library.place", { cell: cell.name, ...(lib ? { library: lib } : {}), inputs, ...(asm ? { assembly: asm.id } : { assemblyTitle: newTitle.trim() || `${out?.model3d?.source === "generated" ? out.model3d.recipe.title : cell.name} assembly` }) });
            setSaid(r.text);
            await s.loadItems();
            if (asm) await s.reload(asm.id);
            else if (r.assembly) s.open(r.assembly.item.id);
          });
          return (
            <>
              {!asm && <input value={newTitle} onChange={(e) => setNewTitle(e.target.value)} placeholder="New assembly's name" aria-label="New assembly name" title="No assembly is open: Place makes one with this part in it" />}
              <button className="primary" disabled={!ok} onClick={place} title={ok ? [maskedPlaceNote(masks), "The part is built (once per size) and added to the assembly beside its parts; then mate it (J)"].filter(Boolean).join(" ") : point?.check.problems.join("; ")} data-masked={masks?.ev?.point.masked ? "1" : "0"}>
                {asm ? `Place in ${asm.title}` : "Place in a new assembly"}
              </button>
              {said && <div className="muted" role="status" aria-label="Placed">{said}</div>}
            </>
          );
        }}
      />
    </div>
  );
}
