/**
 * Plain stand-ins for parts without a shape in the library (batch 45 N): drawn from their kind and connection points,
 * for show, not from a datasheet. In the part's own frame: mm, z up, legs at z = 0. Meshes named as `Connect` names its
 * bodies ("knob", "cap", "lens") are the ones that turn, press or light.
 */
import * as THREE from "three";
import { displayShape } from "./display.ts";
import { type Connect, PLUGGED_BOARDS, type PluggedBoard, type WiringPart } from "@zhinu/core";

const mat = (color: string | number, roughness = 0.7, metalness = 0.05) => new THREE.MeshStandardMaterial({ color, roughness, metalness });
const METAL = () => mat(0xc4c8cc, 0.4, 0.25);

function box(w: number, d: number, h: number, at: [number, number, number], m: THREE.Material): THREE.Mesh {
  const x = new THREE.Mesh(new THREE.BoxGeometry(w, d, h), m);
  x.position.set(at[0], at[1], at[2] + h / 2);
  return x;
}
function cyl(r: number, h: number, at: [number, number, number], m: THREE.Material, r2 = r): THREE.Mesh {
  const x = new THREE.Mesh(new THREE.CylinderGeometry(r2, r, h, 32), m);
  x.rotation.x = Math.PI / 2;
  x.position.set(at[0], at[1], at[2] + h / 2);
  return x;
}
/** A bent leg or wire through these points. */
export function tube(points: [number, number, number][], r: number, m: THREE.Material): THREE.Mesh {
  const path = new THREE.CurvePath<THREE.Vector3>();
  const v = points.map((p) => new THREE.Vector3(...p));
  for (let i = 1; i < v.length; i++) path.add(new THREE.LineCurve3(v[i - 1]!, v[i]!));
  return new THREE.Mesh(new THREE.TubeGeometry(path, (v.length - 1) * 6, r, 8), m);
}
/** A leg: a pointer on it is on the pin (scene.ts `hitAt`). */
function leg(o: THREE.Mesh): THREE.Mesh {
  o.userData["leg"] = true;
  return o;
}
function named(o: THREE.Mesh | THREE.Group, name: string) {
  o.name = name;
  return o;
}

/** A flat picture on a top face: `draw` in mm, x right and y up from the face's front left corner. */
function face(w: number, d: number, z: number, perMm: number, draw: (g: CanvasRenderingContext2D) => void): THREE.Mesh {
  const c = document.createElement("canvas");
  c.width = Math.round(w * perMm);
  c.height = Math.round(d * perMm);
  const g = c.getContext("2d")!;
  g.scale(perMm, perMm);
  draw(g);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  const m = new THREE.Mesh(new THREE.PlaneGeometry(w, d), new THREE.MeshStandardMaterial({ map: t, transparent: true, roughness: 0.75, polygonOffset: true, polygonOffsetFactor: -2 }));
  m.position.set(w / 2, d / 2, z + 0.02);
  return m;
}
/** Text for `face`, whose canvas has y down: y given from the front edge. */
function text(g: CanvasRenderingContext2D, s: string, x: number, y: number, d: number, mm: number, opts: { turn?: boolean; align?: CanvasTextAlign } = {}) {
  g.save();
  g.translate(x, d - y);
  if (opts.turn) g.rotate(-Math.PI / 2);
  g.font = `600 ${mm}px system-ui, sans-serif`;
  g.textAlign = opts.align ?? "center";
  g.textBaseline = "middle";
  g.fillText(s, 0, 0);
  g.restore();
}

/** Resistor bands from "220", "1k", "4k7", "10kΩ"; undefined when the value isn't read. */
export function bandsOf(value: string | undefined): string[] | undefined {
  const m = /^\s*(\d+(?:\.\d+)?)\s*([kKMRr]?)(\d*)\s*(?:Ω|ohms?)?\s*$/i.exec(value ?? "");
  if (!m) return undefined;
  const mult = m[2] === "k" || m[2] === "K" ? 1e3 : m[2] === "M" ? 1e6 : 1;
  const ohm = Number(m[3] ? `${m[1]}.${m[3]}` : m[1]) * mult;
  if (!(ohm >= 0.1)) return undefined;
  let e = Math.floor(Math.log10(ohm)) - 1, d = Math.round(ohm / 10 ** e);
  if (d === 100) (d = 10), e++;
  const C = ["#1c1c1c", "#6b3f22", "#c0302a", "#e07a1e", "#e6c21f", "#3a8a45", "#2f5fb0", "#7b4aa8", "#8a8a8a", "#f2f2f2"];
  const third = e >= 0 ? C[e] : e === -1 ? "#c79a3a" : "#b9bdc2";
  return third ? [C[Math.floor(d / 10)]!, C[d % 10]!, third] : undefined;
}
/**
 * What moves and lights in a stand-in, whatever the library's shape for the part calls its bodies. A knob turns as far as
 * the library's potentiometer (Bourns PTV09, 280°); how far the cap goes down is only so that a press can be seen. A
 * servo's arm is at the run's angle, in degrees. Knob and cap stand in the frame `drawn` has, the middle of the legs.
 */
export const standInMoves = (p: WiringPart): Pick<Connect, "moving" | "light"> =>
  p.kind === "servo" ? { moving: [{ body: "arm", kind: "turn", origin: [37.9, 9.5, 40], axis: [0, 0, 1], from: 0, to: 180 }] }
  : p.kind === "pot" ? { moving: [{ body: "knob", kind: "turn", origin: [0, 7, 8.6], axis: [0, 0, 1], from: 140, to: -140 }] }
  : p.kind === "button" ? { moving: [{ body: "cap", kind: "slide", origin: [0, 0, 4.1], axis: [0, 0, -1], from: 0, to: 0.8 }] }
  : p.kind === "led" ? { light: { body: "lens", colour: p.connect.light?.colour ?? "#ff3b28" } } : {};

export function standIn(p: WiringPart): THREE.Group {
  if (p.kind === "board" || p.kind === "breadboard" || p.kind === "servo") return drawn(p);
  // Drawn round the middle of its legs, wherever the library's shape has its origin.
  const pts = Object.entries(p.connect.points), mid = (i: 0 | 1) => { const v = pts.map(([, q]) => q.at[i]); return (Math.min(...v) + Math.max(...v)) / 2; };
  const cx = mid(0), cy = mid(1);
  const g = drawn({ ...p, connect: { ...p.connect, points: Object.fromEntries(pts.map(([n, q]) => [n, { ...q, at: [q.at[0] - cx, q.at[1] - cy, q.at[2]] }])) } });
  g.position.set(cx, cy, 0);
  return new THREE.Group().add(g);
}

function drawn(p: WiringPart): THREE.Group {
  const g = new THREE.Group();
  const pts = Object.entries(p.connect.points).map(([name, q]) => ({ name, at: q.at }));
  const xs = pts.map((q) => q.at[0]), x0 = Math.min(...xs), x1 = Math.max(...xs);
  const legs = (up: number) => { for (const q of pts) g.add(leg(cyl(0.3, up + 3, [q.at[0], q.at[1], -3], METAL()))); };
  /** Which way along x a leg is: the library's shapes have theirs the other way round than the stand-ins. */
  const side = (...names: string[]) => { const q = names.map((n) => p.connect.points[n]).find(Boolean); return q && q.at[0] > (x0 + x1) / 2 ? 1 : -1; };
  const header = () => {
    for (const q of pts) g.add(leg(box(0.64, 0.64, 11, [q.at[0], q.at[1], -3], METAL())));
    g.add(box(x1 - x0 + 2.5, 2.5, 2.5, [(x0 + x1) / 2, 0, 0], mat("#2b2c31")));
  };
  switch (p.kind) {
    case "breadboard": breadboard(g, p); break;
    case "board": p.board && p.board !== "uno" ? plugged(g, p, PLUGGED_BOARDS[p.board]) : uno(g, p); break;
    case "resistor": {
      const body = 6.3, h = 2.2;
      g.add(leg(tube([[x0, 0, -3], [x0, 0, h], [x1, 0, h], [x1, 0, -3]], 0.3, METAL())));
      const at = (x: number, l: number, r: number, c: string) => { const m = new THREE.Mesh(new THREE.CylinderGeometry(r, r, l, 24), mat(c, 0.6)); m.rotation.z = Math.PI / 2; m.position.set(x, 0, h); g.add(m); };
      at(0, body, 1.1, "#d9b98a");
      at(-body / 2 + 0.7, 1.4, 1.25, "#d9b98a");
      at(body / 2 - 0.7, 1.4, 1.25, "#d9b98a");
      const b = bandsOf(p.value);
      b?.forEach((c, i) => at(i === 0 ? -body / 2 + 0.75 : -1.25 + (i - 1) * 1.2, 0.6, i === 0 ? 1.28 : 1.13, c));
      if (b) at(body / 2 - 0.75, 0.6, 1.28, "#c79a3a");
      break;
    }
    case "diode": {
      const h = 2;
      g.add(leg(tube([[x0, 0, -3], [x0, 0, h], [x1, 0, h], [x1, 0, -3]], 0.3, METAL())));
      const m = new THREE.Mesh(new THREE.CylinderGeometry(1.2, 1.2, 4.4, 24), mat("#222226"));
      m.rotation.z = Math.PI / 2;
      m.position.set(0, 0, h);
      const k = new THREE.Mesh(new THREE.CylinderGeometry(1.23, 1.23, 0.7, 24), mat("#c9ced6"));
      k.rotation.z = Math.PI / 2;
      k.position.set(1.5 * side("K", "1"), 0, h);
      g.add(m, k);
      break;
    }
    case "led": {
      legs(5);
      const lens = new THREE.MeshStandardMaterial({ color: "#c23a34", roughness: 0.25, transparent: true, opacity: 0.88 });
      // Its rim is flat at the cathode, as a real one's; the dark bar there is only for the picture.
      const k = side("K", "1"), rim = new THREE.Shape(), cut = Math.acos(2.35 / 2.95);
      rim.absarc(0, 0, 2.95, cut, 2 * Math.PI - cut, false);
      const flange = new THREE.Mesh(new THREE.ExtrudeGeometry(rim, { depth: 1, bevelEnabled: false, curveSegments: 32 }), lens);
      flange.rotation.z = k > 0 ? 0 : Math.PI;
      flange.position.z = 5;
      g.add(flange, named(box(0.5, 3.6, 1.6, [2.6 * k, 0, 4.9], mat("#17181b")), "cathode"));
      const pr: THREE.Vector2[] = [[0, 0], [2.5, 0], [2.5, 6]].map(([a, b]) => new THREE.Vector2(a, b));
      for (let i = 1; i <= 10; i++) pr.push(new THREE.Vector2(2.5 * Math.cos((i * Math.PI) / 20), 6 + 2.5 * Math.sin((i * Math.PI) / 20)));
      const l = new THREE.Mesh(new THREE.LatheGeometry(pr, 32), lens);
      l.rotation.x = Math.PI / 2;
      l.position.z = 5;
      g.add(named(l, "lens"));
      break;
    }
    case "capacitor": {
      if (p.polar) {
        legs(1.5);
        g.add(cyl(3.1, 11, [0, 0, 1.5], mat("#2d4a86", 0.45)), cyl(2.7, 0.15, [0, 0, 12.5], METAL()));
        // The stripe is on the − side, as on a real one, with a minus in it.
        const k = side("-", "2");
        g.add(named(box(0.25, 2.4, 10.4, [3.02 * k, 0, 1.8], mat("#dfe3ea")), "minus"), box(0.3, 1.4, 0.5, [3.05 * k, 0, 8.6], mat("#17181b")), box(1.6, 2.4, 0.1, [2.2 * k, 0, 12.6], mat("#dfe3ea")));
        // And a + on top at the other leg.
        g.add(named(box(1.8, 0.45, 0.1, [-1.4 * k, 0, 12.62], mat("#17181b")), "plus"), box(0.45, 1.8, 0.1, [-1.4 * k, 0, 12.62], mat("#17181b")));
      } else {
        legs(2.5);
        const m = new THREE.Mesh(new THREE.SphereGeometry(2.6, 24, 16), mat("#d08a3c", 0.6));
        m.scale.set(1, 0.5, 1);
        m.position.z = 4.6;
        g.add(m);
      }
      break;
    }
    case "pot": {
      legs(1);
      // The case stands behind its legs, which bend back into it, as a real one's do.
      for (const q of pts) g.add(leg(box(0.8, 2, 0.4, [q.at[0], q.at[1] + 0.9, 0.7], METAL())));
      g.add(box(12.5, 11, 6.5, [0, 7, 0.6], mat("#2a62a8", 0.55)));
      g.add(cyl(3.4, 1.4, [0, 7, 7.1], METAL()));
      const k = new THREE.Group();
      k.add(cyl(5.6, 8.5, [0, 7, 8.6], mat("#3a3b42", 0.6), 5.1), box(0.9, 4.6, 0.3, [0, 9.3, 17], mat("#ffffff", 0.5)), box(0.9, 0.3, 7, [0, 12.45, 9.6], mat("#ffffff", 0.5)));
      g.add(named(k, "knob"));
      break;
    }
    case "button": {
      legs(1);
      g.add(box(6.2, 6.2, 3.4, [0, 0, 0.5], mat("#2b2c31")), box(5.6, 5.6, 0.3, [0, 0, 3.9], METAL()));
      g.add(named(cyl(1.75, 1.9, [0, 0, 4.1], mat("#c8402f", 0.5)), "cap"));
      break;
    }
    case "buzzer": {
      legs(1);
      g.add(cyl(6, 8.5, [0, 0, 0.3], mat("#222326", 0.6)), cyl(1.1, 0.1, [0, 0, 8.8], mat("#07080a")));
      break;
    }
    case "servo": {
      // The library's Servo-standard, plainer, in the same frame (server wiring.ts servoConnect).
      const dark = mat("#26282c", 0.6), a = new THREE.Group();
      g.add(box(40, 19, 36, [27.9, 9.5, 0], dark), box(55.8, 18, 2.6, [27.9, 9.5, 27], dark), cyl(7, 1.6, [37.9, 9.5, 36], dark), cyl(3, 3, [37.9, 9.5, 37.6], mat("#efebd9")));
      g.add(box(8.6, 3.6, 1.2, [51.8, 9.5, 0.7], mat("#c8402f")), box(14, 7.8, 2.6, [63, 9.5, 0], mat("#1b1c1f")));
      // Its three contacts, at the open end.
      for (const q of pts) g.add(box(0.1, 0.9, 0.9, [q.at[0], q.at[1], q.at[2] - 0.45], METAL()));
      a.add(cyl(4.5, 2.8, [37.9, 9.5, 40], mat("#f3f1e8")), box(23, 5, 1.8, [49.6, 9.5, 40.6], mat("#f3f1e8")));
      g.add(named(a, "arm"));
      break;
    }
    case "chip": {
      for (const q of pts) g.add(leg(box(0.5, 0.4, 5.5, [q.at[0], q.at[1], -3], METAL())));
      g.add(box(x1 - x0 + 2.2, 6.4, 3.4, [0, 0, 0.8], mat("#2b2c31")), cyl(0.6, 0.1, [x0, -2, 4.2], mat("#6a6b72")));
      break;
    }
    case "sensor": sensor(g, p, pts, legs, (x0 + x1) / 2); break;
    case "display": {
      const d = displayShape(p, pts, { box, mat, pin: (x, y) => leg(box(0.64, 0.64, 8, [x, y, -3], METAL())) });
      if (d) g.add(d);
      else header();
      break;
    }
    default: header();
  }
  return g;
}

/** A sensor as it is known by sight: the HC-SR04's two eyes (its sheet's 45 × 20 mm), the DHT22's white grille, else a TO-92. */
function sensor(g: THREE.Group, p: WiringPart, pts: { name: string; at: readonly number[] }[], legs: (up: number) => void, mid: number) {
  if (p.model === "HC-SR04") {
    // The board stands on its pins and looks to the front, where the obstacle is.
    for (const q of pts) g.add(leg(box(0.64, 0.64, 8, [q.at[0]!, q.at[1]!, -3], METAL())));
    g.add(box(45, 1.6, 20, [mid, 0, 4], mat("#1f5f9e", 0.55)));
    for (const x of [-13, 13]) {
      const eye = new THREE.Mesh(new THREE.CylinderGeometry(8, 8, 12, 40), METAL()), mesh = new THREE.Mesh(new THREE.CylinderGeometry(6.6, 6.6, 0.2, 40), mat("#3a3c42", 0.9));
      eye.position.set(mid + x, -6.8, 14);
      mesh.position.set(mid + x, -12.9, 14);
      g.add(eye, mesh);
    }
    return;
  }
  legs(3);
  if (p.model === "DHT22") {
    g.add(box(15.1, 7.7, 20, [mid, 0, 3], mat("#f2f2ee", 0.7)));
    for (let r = 0; r < 6; r++) for (const x of [-3.6, 0, 3.6]) g.add(box(2.4, 0.1, 1.2, [mid + x, -3.86, 7 + r * 2.4], mat("#8b8d92", 0.9)));
    return;
  }
  // A TO-92: round with a flat front.
  const s = new THREE.Shape(), a = Math.asin(1.4 / 2.4);
  s.absarc(0, 0, 2.4, -a, Math.PI + a, false);
  const body = new THREE.Mesh(new THREE.ExtrudeGeometry(s, { depth: 4.6, bevelEnabled: false, curveSegments: 32 }), mat("#222326"));
  body.position.set(mid, 0, 3);
  g.add(body);
}

function breadboard(g: THREE.Group, p: WiringPart) {
  const pts = Object.entries(p.connect.points), w = Math.max(...pts.map(([, q]) => q.at[0])) + 5, d = Math.max(...pts.map(([, q]) => q.at[1])) + 4, top = pts[0]![1].at[2];
  g.add(box(w, d, top, [w / 2, d / 2, 0], mat("#f1eee6", 0.85)));
  const y = (r: string) => p.connect.points[`${r}1`]?.at[1] ?? 0;
  g.add(face(w, d, top, 10, (c) => {
    c.fillStyle = "#d8d3c6";
    c.fillRect(0, d - (y("f") + y("e")) / 2 - 1.4, w, 2.8);
    for (const [a, b] of [["-", "+"], ["j-", "j+"]] as const) {
      c.fillStyle = "#3b62b0";
      c.fillRect(4, d - y(a) + 1.5, w - 8, 0.3);
      c.fillStyle = "#c8402f";
      c.fillRect(4, d - y(b) - 1.8, w - 8, 0.3);
    }
    for (const [, q] of pts) {
      c.fillStyle = "#b9b4a6";
      c.fillRect(q.at[0] - 0.75, d - q.at[1] - 0.75, 1.5, 1.5);
      c.fillStyle = "#3a3933";
      c.fillRect(q.at[0] - 0.5, d - q.at[1] - 0.5, 1, 1);
    }
    c.fillStyle = "#77736a";
    for (const r of "abcdefghij") for (const x of [2.4, w - 2.4]) text(c, r, x, y(r), d, 1.7);
    for (const [n, q] of pts) {
      const m = /^([aj])(\d+)$/.exec(n);
      if (m && (m[2] === "1" || Number(m[2]) % 5 === 0)) text(c, m[2]!, q.at[0], q.at[1] + (m[1] === "a" ? -2.3 : 2.3), d, 1.6);
    }
  }));
}

function uno(g: THREE.Group, p: WiringPart) {
  const W = 68.6, D = 53.4, z = 1.6;
  g.add(box(W, D, z, [W / 2, D / 2, 0], mat("#1f6f8b", 0.55)));
  const dark = () => mat("#26272c", 0.7);
  // A socket strip along each run of points 2.54 mm apart.
  for (const row of [2.54, 50.8]) {
    const xs = Object.values(p.connect.points).filter((q) => Math.abs(q.at[1] - row) < 1).map((q) => q.at[0]).sort((a, b) => a - b);
    let from = 0;
    for (let i = 1; i <= xs.length; i++) if (i === xs.length || xs[i]! - xs[i - 1]! > 2.6) {
      g.add(box(xs[i - 1]! - xs[from]! + 2.54, 2.54, 8.5, [(xs[from]! + xs[i - 1]!) / 2, row, z], dark()));
      from = i;
    }
  }
  const sockets = face(W, D, 10.1, 10, (c) => { for (const q of Object.values(p.connect.points)) { c.fillStyle = "#0c0c0f"; c.fillRect(q.at[0] - 0.55, D - q.at[1] - 0.55, 1.1, 1.1); c.strokeStyle = "#8a8c92"; c.lineWidth = 0.15; c.strokeRect(q.at[0] - 0.55, D - q.at[1] - 0.55, 1.1, 1.1); } });
  g.add(sockets);
  g.add(box(16, 12, 10.8, [1.8, 38, z], METAL()), box(13.5, 9, 10.8, [4.8, 8, z], dark()));
  g.add(box(35.5, 7.2, 3.6, [46, 17, z], dark()), cyl(0.8, 0.05, [30, 17, z + 3.6], mat("#55565f")));
  g.add(box(10.5, 4, 3.4, [26, 28, z], METAL()), box(6, 6, 2, [6.5, 49, z], METAL()), cyl(1.6, 1.4, [6.5, 49, z + 2], mat("#c8402f")));
  g.add(face(W, D, z, 14, (c) => {
    c.fillStyle = "#eaf6fa";
    for (const [n, q] of Object.entries(p.connect.points)) {
      const far = q.at[1] > D / 2, s = n.replace(/^D(\d+)$/, "$1").replace(/^GND\d$/, "GND");
      text(c, s, q.at[0], q.at[1] + (far ? -2 : 2), D, 1.75, { turn: true, align: far ? "right" : "left" });
    }
    text(c, p.ref, 56, 30, D, 4.5);
  }));
}

/** A board on pins, plain: its outline, every pin with its name, and where the USB socket is. Not to scale in height. */
function plugged(g: THREE.Group, p: WiringPart, b: PluggedBoard) {
  const [W, D] = b.size, z = 2.5, t = 1.6, top = z + t, along = W > D, pins = b.pins;
  g.add(box(W, D, t, [W / 2, D / 2, z], mat("#1f6f8b", 0.55)));
  for (const q of pins) g.add(leg(box(0.64, 0.64, z + t + 3.6, [q.at[0], q.at[1], -3], METAL())));
  // The header's plastic, one strip a row.
  const side = along ? 1 : 0, run = along ? 0 : 1;
  for (const row of new Set(pins.map((q) => q.at[side]))) {
    const at = pins.filter((q) => q.at[side] === row).map((q) => q.at[run]), mid = (Math.min(...at) + Math.max(...at)) / 2, long = Math.max(...at) - Math.min(...at) + 2.54;
    g.add(along ? box(long, 2.5, z, [mid, row, 0], mat("#26272c")) : box(2.5, long, z, [row, mid, 0], mat("#26272c")));
  }
  // Its socket is at the end that `turn` puts to the left.
  const usb: [number, number, number] = b.turn === 180 ? [W - 3, D / 2, top] : b.turn === 90 ? [W / 2, D - 2, top] : [W / 2, 2, top];
  g.add(along ? box(8, 7.5, 2.8, usb, METAL()) : box(7.5, 6, 2.8, usb, METAL()));
  g.add(face(W, D, top, 16, (c) => {
    c.fillStyle = "#eaf6fa";
    for (const q of pins) {
      const s = q.point.replace(/^(GND|RESET)\d$/, "$1").replace("RESET", "RST"), first = q.at[side] < (along ? D : W) / 2;
      // Read from the front with the socket to the left, whichever way the board lies in its own frame.
      if (along) turnedText(c, s, q.at[0], q.at[1] + (first ? 1.6 : -1.6), D, 1.5, 90, first ? "left" : "right");
      else turnedText(c, s, q.at[0] + (first ? 1.6 : -1.6), q.at[1], D, 1.5, 0, first ? "left" : "right");
    }
    turnedText(c, p.ref, W / 2, D / 2, D, 3.5, b.turn === 180 ? 180 : b.turn === 90 ? -90 : 90, "center");
  }));
}
/** As `text`, at any angle: degrees anticlockwise. */
function turnedText(g: CanvasRenderingContext2D, s: string, x: number, y: number, d: number, mm: number, deg: number, align: CanvasTextAlign) {
  g.save();
  g.translate(x, d - y);
  g.rotate((-deg * Math.PI) / 180);
  g.font = `600 ${mm}px system-ui, sans-serif`;
  g.textAlign = align;
  g.textBaseline = "middle";
  g.fillText(s, 0, 0);
  g.restore();
}

/** A word that always faces the viewer, on its own colour (mm: 4 high). */
export function labelSprite(words: string, colour: string): THREE.Sprite {
  const c = document.createElement("canvas"), g = c.getContext("2d")!, font = "600 44px system-ui, sans-serif";
  g.font = font;
  const w = Math.ceil(g.measureText(words).width) + 28;
  c.width = w;
  c.height = 64;
  g.fillStyle = colour;
  g.beginPath();
  g.roundRect(0, 0, w, 64, 16);
  g.fill();
  g.font = font;
  g.fillStyle = "#ffffff";
  g.textAlign = "center";
  g.textBaseline = "middle";
  g.fillText(words, w / 2, 34);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: t, transparent: true }));
  s.scale.set((4 * w) / 64, 4, 1);
  return s;
}
