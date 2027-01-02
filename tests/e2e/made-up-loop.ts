/**
 * LOOP-EX1, a made-up test point to hook a probe on (test data, no maker's part): a flat strip bent to a loop, its two ends
 * lying side by side as feet. Drawn in Niulang, every size a named parameter with a note, as a part from a drawing would be.
 * The feet's angle is worked out from the three sizes that decide it.
 */
import type { NiulangSessionMethods } from "../../packages/niulang-core/src/index.ts";
import type { Methods, SessionClient } from "@zhinu/core";

const LENGTH = 4.6, OVER = 3.3, WIDTH = 1.2, HEIGHT = 2.8, METAL = 0.4, BEND = 0.6;
/** The two ends of the strip lie side by side, turned by this; then their outer corners are LENGTH and OVER apart. */
export const footAngle = (() => {
  let lo = 0.1, hi = 0.5; // radians
  const over = (a: number) => 2 * (Math.tan(a) * (LENGTH / 2 - WIDTH * Math.sin(a)) + WIDTH * Math.cos(a)) - OVER;
  for (let i = 0; i < 60; i++) { const m = (lo + hi) / 2; if (Math.sign(over(m)) === Math.sign(over(hi))) hi = m; else lo = m; }
  return Math.round(((lo * 180) / Math.PI) * 100) / 100;
})();

export const PARAMS: Record<string, [value: string, note: string]> = {
  length: [`${LENGTH} mm`, "Made up: over the loop"],
  over_feet: [`${OVER} mm`, "Made up: over both feet"],
  width: [`${WIDTH} mm`, "Made up: the strip's width"],
  height: [`${HEIGHT} mm`, "Made up: from the board to the top"],
  metal: [`${METAL} mm`, "Made up: the strip's thickness"],
  bend: [`${BEND} mm`, "Made up: the bends' outside radius"],
  foot_angle: [`${footAngle} deg`, "Worked out: with the two ends side by side, length, over_feet and width give this angle"],
};

type Pt = [number, number];
const line = (id: string, from: Pt, to: Pt) => ({ id, type: "line" as const, from, to });
/** A rounded rectangle: `l` left, `b` bottom, `w` x `h`, corner radius `r`; its constraints hold it by expressions. */
function rounded(k: string, [l, b, w, h, r]: number[], e: { left: string; bottom: string; w: string; h: string; r: string }) {
  const L = l!, B = b!, R = L + w!, T = B + h!, q = r!;
  const arc = (id: string, from: Pt, to: Pt, center: Pt) => ({ id, type: "arc" as const, from, to, center, ccw: true });
  const elements = [
    line(`${k}b`, [L + q, B], [R - q, B]), arc(`${k}br`, [R - q, B], [R, B + q], [R - q, B + q]), line(`${k}r`, [R, B + q], [R, T - q]), arc(`${k}tr`, [R, T - q], [R - q, T], [R - q, T - q]),
    line(`${k}t`, [R - q, T], [L + q, T]), arc(`${k}tl`, [L + q, T], [L, T - q], [L + q, T - q]), line(`${k}l`, [L, T - q], [L, B + q]), arc(`${k}bl`, [L, B + q], [L + q, B], [L + q, B + q]),
  ];
  const ids = elements.map((x) => x.id), next = (i: number) => ids[(i + 1) % 8]!;
  const constraints = [
    ...ids.map((id, i) => ({ id: `${k}c${i}`, type: "coincident", refs: [`${id}.end`, `${next(i)}.start`] })),
    { id: `${k}h1`, type: "horizontal", refs: [`${k}b`] }, { id: `${k}h2`, type: "horizontal", refs: [`${k}t`] }, { id: `${k}v1`, type: "vertical", refs: [`${k}r`] }, { id: `${k}v2`, type: "vertical", refs: [`${k}l`] },
    // Each corner's centre is level with both its ends, so it is tangent to both sides.
    ...(["br", "tr", "tl", "bl"] as const).flatMap((c, i) => [
      { id: `${k}${c}1`, type: i % 2 ? "horizontal" : "vertical", refs: [`${k}${c}.start`, `${k}${c}.center`] }, { id: `${k}${c}2`, type: i % 2 ? "vertical" : "horizontal", refs: [`${k}${c}.end`, `${k}${c}.center`] },
    ]),
    { id: `${k}R`, type: "radius", refs: [`${k}br`], value: q, expr: e.r }, ...["tr", "tl", "bl"].map((c) => ({ id: `${k}R${c}`, type: "equal", refs: [`${k}br`, `${k}${c}`] })),
    { id: `${k}x`, type: "distanceX", refs: ["origin", `${k}l.start`], value: L, expr: e.left }, { id: `${k}y`, type: "distanceY", refs: ["origin", `${k}b.start`], value: B, expr: e.bottom },
    { id: `${k}w`, type: "distanceX", refs: [`${k}l.start`, `${k}r.start`], value: w, expr: e.w }, { id: `${k}ht`, type: "distanceY", refs: [`${k}b.start`, `${k}t.start`], value: h, expr: e.h },
  ];
  return { elements, constraints };
}
/** One end of the strip, flat on the board and turned: from its corner to where the bend begins. `s` 1: the back left one; −1: the other, turned by half a turn. */
function foot(s: 1 | -1) {
  const a = (footAngle * Math.PI) / 180, sin = Math.sin(a), cos = Math.cos(a), y = OVER / 2;
  const p1: Pt = [-(y - WIDTH * cos) / Math.tan(a) + WIDTH * sin, y], p0: Pt = [p1[0] - WIDTH * sin, y - WIDTH * cos], x = LENGTH / 2 - BEND;
  const p2: Pt = [x, p1[1] - (x - p1[0]) * Math.tan(a)], p3: Pt = [x, -x * Math.tan(a)];
  const at = (p: Pt): Pt => [s * p[0], s * p[1]], neg = s === 1 ? "" : "-";
  return {
    elements: [line("end", at(p0), at(p1)), line("outer", at(p1), at(p2)), line("bend", at(p2), at(p3)), line("inner", at(p3), at(p0))],
    constraints: [
      ...["end", "outer", "bend", "inner"].map((id, i, all) => ({ id: `c${i}`, type: "coincident", refs: [`${id}.end`, `${all[(i + 1) % 4]}.start`] })),
      { id: "w", type: "distance", refs: ["end"], value: WIDTH, expr: "width", name: "Strip width" },
      { id: "sq", type: "perpendicular", refs: ["end", "inner"] }, { id: "par", type: "parallel", refs: ["outer", "inner"] }, { id: "v", type: "vertical", refs: ["bend"] },
      // The two ends touch along a line through the middle.
      { id: "mid", type: "pointOn", refs: ["origin", "inner"] },
      { id: "turn", type: "angle", refs: ["outer"], value: s === 1 ? -footAngle : 180 - footAngle, expr: s === 1 ? "-foot_angle" : "180 deg - foot_angle", name: "Turned" },
      { id: "over", type: "distanceY", refs: ["origin", "outer.start"], value: s * y, expr: `${neg}over_feet / 2`, name: "Half over the feet" },
      { id: "x", type: "distanceX", refs: ["origin", "bend.start"], value: s * x, expr: s === 1 ? "length / 2 - bend" : "bend - length / 2" },
    ],
  };
}
const ring = () => {
  const o = rounded("o", [-LENGTH / 2, 0, LENGTH, HEIGHT, BEND], { left: "-length / 2", bottom: "0 mm", w: "length", h: "height", r: "bend" });
  const i = rounded("i", [METAL - LENGTH / 2, METAL, LENGTH - 2 * METAL, HEIGHT - 2 * METAL, BEND - METAL], { left: "metal - length / 2", bottom: "metal", w: "length - 2 * metal", h: "height - 2 * metal", r: "bend - metal" });
  return { elements: [...o.elements, ...i.elements], constraints: [...o.constraints, ...i.constraints] };
};
export const SKETCHES = [
  { title: "Loop", support: { kind: "datum", plane: "XZ" }, plane: { origin: [0, 0, 0], normal: [0, -1, 0], xDir: [1, 0, 0] }, ...ring() },
  { title: "Foot, back left", support: { kind: "datum", plane: "XY" }, ...foot(1) },
  { title: "Foot, front right", support: { kind: "datum", plane: "XY" }, ...foot(-1) },
];

/** Draw it in the library cell `item` and save it as the cell's 3D. */
export async function drawLoop(c: SessionClient<Methods & NiulangSessionMethods>, item: string): Promise<void> {
  const from = "A made-up part (test data)";
  const [loop, back, front] = SKETCHES;
  // The table of sizes comes with the first body, so that is drawn with numbers first and then held by the names.
  const first = await c.call("niulang.feature.add", { item, reason: from, feature: { feature: "pad", title: "Loop", sketch: { ...loop, constraints: loop!.constraints.map((k) => ({ ...k, expr: undefined })) }, length: WIDTH, sideType: "symmetric" } as never });
  await c.call("niulang.params.set", { item, set: Object.fromEntries(Object.entries(PARAMS).map(([k, [v]]) => [k, v])), notes: Object.fromEntries(Object.entries(PARAMS).map(([k, [, n]]) => [k, n])), material: null, colour: "silver", reason: `${from}` });
  await c.call("niulang.feature.edit", { feature: first.features[0]!.feature.id, set: { sketch: loop, length: "width" }, reason: `${from}: held by its named sizes` });
  for (const f of [back, front]) await c.call("niulang.feature.add", { item, reason: from, feature: { feature: "pad", title: f!.title, sketch: f, length: "metal" } as never });
  await c.call("niulang.library.add", { item, note: from });
}
