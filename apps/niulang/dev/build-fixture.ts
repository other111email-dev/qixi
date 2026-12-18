/**
 * The app's own stand-in knowledge base (apps/niulang/test/fixture-kb), until batch 8's S1 fixture
 * (fixtures/niulang, from the real ecc83 board) is merged: a made-up 80 × 60 mm board with an ECC83-sized
 * valve and four M3 holes P5–P8, and two enclosures, good (fits) and bad (standoff 2 is 0.6 mm off, the lid
 * 5 mm lower so the valve hits it). Files in the formats of @niulang/core (Niulang D0008); STEP from
 * @qixi/step's test writer. Run: `node apps/niulang/dev/build-fixture.ts`.
 *
 * Board frame: y up, bottom face at z = 0 (src/frames.ts boardToItem). Enclosure frame: inner floor at z = 0.
 * The board sits on the standoffs: translate z = 6 in the assemblies.
 *
 * Cells in the kbSchemaVersion 7 layout (Qixi Q0008, Niulang 0226): identity in each cell's README front matter, refs
 * in `views/3d/3d.jsonl` and the STEPs brought in in `views/3d/imported/`, assemblies in `views/assembly/assembly.jsonl`, the board's STEP in `views/layout/derived/`; the kind comes from
 * the views (Q0006). Still under products/ (the stub has no projects).
 */
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { type Assembly, type Body, cellFilePath, cellReadmePath, type FaceFingerprint, importedStepPath, type Interface, layoutStepPath, type NamedRef, newCellNode, type RefsFile } from "@niulang/core";
import { encodeView3d, frontMatterText, isView3dFile, type KnowledgeNode, nodeToKnowledgeLine, writeKnowledgeFile } from "@zhinu/core";
import { writeStep, type Solid } from "@qixi/step/testing";

const root = join(dirname(fileURLToPath(import.meta.url)), "../test/fixture-kb");
const at = "2026-11-24T20:00:00.000Z";
const prov = { by: "claude-opus-5-5", at, origin: "ai" as const, verified: false, note: "Stand-in test fixture (apps/niulang/dev/build-fixture.ts), not a real design." };

const write = (path: string, data: unknown) => {
  const p = join(root, path);
  mkdirSync(dirname(p), { recursive: true });
  // A view file (3d.jsonl / assembly.jsonl, Niulang 0226): its nodes, written by the shared writer (Qixi Q0011).
  const nodes = (d: unknown) => (d && typeof d === "object" && "kind" in d ? [d] : Object.values(d as object)) as Record<string, unknown>[];
  writeFileSync(p, typeof data === "string" ? data : isView3dFile(path) ? encodeView3d(path, nodes(data)).text : JSON.stringify(data, null, 2) + "\n");
};
/** A cell's README: identity in the front matter (no kind: its views say it, Q0006). */
const cell = (id: string, title: string, extra: { partNumber?: string; revision?: string } = {}) =>
  write(cellReadmePath(`products/${id}`), frontMatterText({ ...newCellNode({ id, title, ...extra }), provenance: prov }, `# ${title}\n`));
const body = (id: string, title: string): Body => ({ id, kind: "mechanical-body", schemaVersion: 1, is: { body: id }, title, units: "mm", about: [], provenance: prov });

rmSync(root, { recursive: true, force: true });
write("README.md", "# Niulang app test fixture\n\nMade-up board and enclosures for the app's tests and dev stub (apps/niulang/dev/build-fixture.ts). Not a real design.\n");

// ── The board ───────────────────────────────────────────────────────────────
const T = 1.6;
const holes = [
  { ref: "P5", part: "a5000000-0000-4000-8000-000000000005", at: [4, 4] as [number, number], diameter: 3.2 },
  { ref: "P6", part: "a5000000-0000-4000-8000-000000000006", at: [76, 4] as [number, number], diameter: 3.2 },
  { ref: "P7", part: "a5000000-0000-4000-8000-000000000007", at: [76, 56] as [number, number], diameter: 3.2 },
  { ref: "P8", part: "a5000000-0000-4000-8000-000000000008", at: [4, 56] as [number, number], diameter: 3.2 },
];
cell("ecc83", "ECC83 preamp board (stand-in)", { partNumber: "ECC83-PP", revision: "A" });
write(layoutStepPath("products/ecc83"), writeStep("ecc83_PCB", [
  { kind: "box", min: [0, -60, 0], max: [80, 0, T] },
  { kind: "cylinder", center: [40, -30], radius: 11, z: [T, T + 35] }, // U1, the valve
  { kind: "cylinder", center: [20, -20], radius: 5, z: [T, T + 12] }, // C1
  { kind: "box", min: [55, -48, T], max: [65, -45, T + 3] }, // R1
]));
write(`${layoutStepPath("products/ecc83")}.json`, body("ecc83-board", "ECC83 board"));
// What the server reads from the KiCad board (ItemView.board); the stub takes it from here.
write("products/ecc83/_stub/board.json", {
  holes,
  outline: [[[0, 0], [80, 0], [80, 60], [0, 60], [0, 0]]],
  thickness: T,
  heights: [
    { ref: "U1", part: "a5000000-0000-4000-8000-000000000101", height: 35, source: "claim" },
    { ref: "C1", part: "a5000000-0000-4000-8000-000000000102", height: 12, source: "model" },
    { ref: "R1", part: "a5000000-0000-4000-8000-000000000103", height: 3, source: "fitted" },
  ],
});

// ── The enclosures ──────────────────────────────────────────────────────────
const cylFaces = (cx: number, cy: number, r: number, z0: number, z1: number): FaceFingerprint[] => [
  { surface: "plane", area: Math.PI * r * r, centroid: [cx, cy, z1], normal: [0, 0, 1] },
  { surface: "cylinder", area: 2 * Math.PI * r * (z1 - z0), centroid: [cx, cy, (z0 + z1) / 2], axis: [0, 0, 1], radius: r },
];

function enclosure(id: string, title: string, opts: { standoff2dx: number; height: number; lostCutout: boolean }) {
  const H = opts.height, so = 6, r = 3;
  const standoffs: [number, number][] = holes.map((h, i) => [h.at[0] + (i === 1 ? opts.standoff2dx : 0), -h.at[1]]);
  const base: Solid[] = [
    { kind: "box", min: [-5, -65, -3], max: [85, 5, 0] }, // floor
    { kind: "box", min: [-5, -65, 0], max: [-3, 5, H] }, // walls
    { kind: "box", min: [83, -65, 0], max: [85, 5, H] },
    { kind: "box", min: [-3, -65, 0], max: [83, -63, H] },
    { kind: "box", min: [-3, 3, 0], max: [83, 5, H] },
    ...standoffs.map(([x, y]): Solid => ({ kind: "cylinder", center: [x, y], radius: r, z: [0, so] })),
  ];
  const dir = `products/${id}`;
  cell(id, title, { partNumber: `ENC-${id.toUpperCase()}` });
  write(importedStepPath(dir, "base"), writeStep(`${id}_base`, base));
  write(`${importedStepPath(dir, "base")}.json`, body(`${id}-base`, "Base"));
  write(importedStepPath(dir, "lid"), writeStep(`${id}_lid`, [{ kind: "box", min: [-5, -65, H], max: [85, 5, H + 2] }]));
  write(`${importedStepPath(dir, "lid")}.json`, body(`${id}-lid`, "Lid"));
  const refs: NamedRef[] = standoffs.map(([x, y], i) => ({
    id: `${id}-so${i + 1}`, kind: "named-ref", is: { ref: `${id}-so${i + 1}` }, name: `Standoff ${i + 1}`, aliases: [], body: `${id}-base`, role: "mount",
    geometry: { type: "axis", origin: [x, y, so], dir: [0, 0, 1], radius: r }, faces: cylFaces(x, y, r, 0, so), provenance: prov,
  }));
  refs.push({
    id: `${id}-lid-inner`, kind: "named-ref", is: { ref: `${id}-lid-inner` }, name: "Lid inner face", aliases: [], body: `${id}-lid`, role: "clearance-face",
    geometry: { type: "plane", origin: [40, -30, H], normal: [0, 0, -1] }, faces: [{ surface: "plane", area: 90 * 70, centroid: [40, -30, H], normal: [0, 0, -1] }], provenance: prov,
  });
  if (opts.lostCutout) {
    refs.push({
      id: `${id}-cutout`, kind: "named-ref", is: { ref: `${id}-cutout` }, name: "Jack cutout", aliases: [], body: `${id}-base`, role: "cutout",
      geometry: { type: "faces" }, faces: [{ surface: "cylinder", area: 60, centroid: [84, -30, 20], axis: [1, 0, 0], radius: 4.75 }], lost: true, provenance: prov,
    });
  }
  write(cellFilePath(dir, "refs.json"), Object.fromEntries(refs.map((r) => [r.id, r])) satisfies RefsFile);
}
enclosure("enclosure-good", "ECC83 enclosure", { standoff2dx: 0, height: 45, lostCutout: false });
enclosure("enclosure-bad", "ECC83 enclosure (rev B, bad)", { standoff2dx: 0.6, height: 40, lostCutout: true });

// ── The assemblies ──────────────────────────────────────────────────────────
function assembly(id: string, title: string, enc: string, holesWithInterface: string[]) {
  const dir = `products/${id}`;
  cell(id, title);
  const a: Assembly = {
    id: `${id}-assembly`, kind: "assembly", schemaVersion: 1, provenance: prov,
    instances: [
      { id: "board", item: "ecc83", alias: "Board", transform: { translate: [0, 0, 6], rotate: [0, 0, 0, 1] } },
      { id: "enclosure", item: enc, alias: "Enclosure", transform: { translate: [0, 0, 0], rotate: [0, 0, 0, 1] } },
    ],
  };
  write(cellFilePath(dir, "assembly.json"), a);
  const ifs: Interface[] = holesWithInterface.map((ref) => {
    const n = holes.findIndex((h) => h.ref === ref) + 1, h = holes[n - 1]!;
    return {
      id: `${id}-if-${ref.toLowerCase()}`, kind: "interface", interface: "mounting", title: `${ref} on Standoff ${n}`,
      sides: [{ side: "board", item: "ecc83", ref, part: h.part }, { side: "mechanical", item: enc, namedRef: `${enc}-so${n}` }],
      tolerance: 0.2, about: [{ item: "ecc83" }, { item: enc }, { part: h.part, alias: ref }, { ref: `${enc}-so${n}`, alias: `Standoff ${n}` }], provenance: prov,
    };
  });
  // One node per line in the cell's knowledge.jsonl (Qixi Q0012).
  write(`${dir}/knowledge/knowledge.jsonl`, writeKnowledgeFile(ifs.map((i) => nodeToKnowledgeLine(i as unknown as Record<string, unknown>) as KnowledgeNode)));
}
assembly("asm-good", "ECC83 in its enclosure", "enclosure-good", ["P5", "P6", "P7"]); // P8 left for interface.propose
assembly("asm-bad", "ECC83 in enclosure rev B", "enclosure-bad", ["P5", "P6", "P7", "P8"]);
console.log(`fixture written to ${root}`);
