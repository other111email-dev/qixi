/**
 * The Phase 0 demo knowledge base (docs/batch-8.md item 3, Niulang D0010):
 * the ecc83 board item from KiCad's demo, a good and a bad enclosure written
 * by @niulang/core's STEP writer, an assembly for each, named refs found on
 * the STEP as occt-import-js reads it, and the mounting interfaces.
 *
 * KiCad's demo board is GPL (Debian's kicad-demos copyright), so it is read
 * in place, never copied: the board cell points at it from `_kb/local/cells.json`
 * (a machine path, never in a shared file: Qixi Q0005, e8), and the board STEP
 * (made from it by `kicad-cli pcb export step`, in its layout view's derived/)
 * is generated, not committed.
 *
 * Written in the kbSchemaVersion 6 layout (Qixi Q0008): each cell's identity in
 * its README's front matter, its files in `views/3d/`, `views/assembly/`,
 * `views/layout/derived/`; the project's node in `projects/ecc83-pp/README.md`
 * (main: the top cell, ecc83-in-enclosure) and its own `AGENTS.md`.
 *
 * Numbers (enclosure frame, mm; the board's frame is kicad-cli's STEP frame,
 * x as KiCad, y flipped, underside at z = 0):
 *   board outline x 121.285…173.355, y 90.17…136.525 (KiCad), holes P5–P8 M3;
 *   board placed at (−119.285, 138.525, 6): 2 mm from every inner wall,
 *   on standoffs 6 mm tall (r 3) at the holes; floor z −2…0; walls 2 mm.
 *   Standoff 2 (under P5) is 0.05 mm off on purpose, inside the 0.2 mm tolerance.
 *   Good: lid's inside at z 70. Bad: Standoff 3 (under P6) 0.6 mm off in x,
 *   and the lid's inside at z 60, under the valve U1 (56 mm claimed, top at 63.6).
 */
import { encodeView3d } from "@zhinu/core";
import { kicadCliInstalled, runKicadCliSync } from "@zhinu/server/kicad-cli";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { cellFilePath, cellReadmePath, type FaceFit, fingerprintOf, geometryOf, importedStepPath, layoutStepPath, type NamedRef, newCellNode, type Solid, type Vec3, writeStep } from "@niulang/core";
import { frontMatterText, KB_LOCAL_CELLS, type KnowledgeNode, newKbFiles, nodeToKnowledgeLine, projectNode, rewriteItemPaths, writeKnowledgeFile } from "@zhinu/kb";

/** A knowledge.jsonl's text from a map of id → node (D0016 `provenance` → `prov` on the line, Qixi Q0012). */
const knowledgeText = (nodes: Record<string, unknown>) => writeKnowledgeFile(Object.values(nodes).map((n) => nodeToKnowledgeLine(n as Record<string, unknown>) as KnowledgeNode));
import { readStep } from "./step.ts";

export const ECC83_PCB = "/usr/share/kicad/demos/ecc83/ecc83-pp.kicad_pcb";
const AT = "2026-11-24T00:00:00Z";
const PROV = { by: "claude-opus-5-5", at: AT, origin: "ai" as const, verified: false, note: "written by fixtures/niulang/build.ts (batch 8, directed by Ben)" };

/** Board frame → enclosure frame: where the board sits. */
export const BOARD_AT: Vec3 = [-119.285, 138.525, 6];
const HOLES: Record<string, [number, number]> = { P5: [125.095, 93.98], P6: [169.545, 93.98], P7: [169.545, 132.715], P8: [125.095, 132.715] };
const inEnclosure = (p: [number, number]): [number, number] => [p[0] + BOARD_AT[0], -p[1] + BOARD_AT[1]];
const INNER: [number, number] = [56.07, 50.355];
const WALL = 2;
const STANDOFF = { r: 3, h: 6 };

interface Variant {
  id: string;
  title: string;
  lidZ: number;
  /** Standoff n → offset added to its hole position. */
  shift: Record<number, [number, number]>;
  assembly: { id: string; title: string };
}

export const VARIANTS: Variant[] = [
  { id: "ecc83-enclosure", title: "ECC83 enclosure", lidZ: 70, shift: { 2: [0.05, 0] }, assembly: { id: "ecc83-in-enclosure", title: "ECC83 board in its enclosure" } },
  { id: "ecc83-enclosure-bad", title: "ECC83 enclosure (bad)", lidZ: 60, shift: { 2: [0.05, 0], 3: [0.6, 0] }, assembly: { id: "ecc83-in-bad-enclosure", title: "ECC83 board in the bad enclosure" } },
];

/** Standoff n sits under this hole. */
const STANDOFF_HOLE = ["P8", "P5", "P6", "P7"] as const;

function baseSolids(v: Variant): Solid[] {
  const [W, D] = INNER, H = v.lidZ;
  const solids: Solid[] = [
    { type: "box", name: "floor", min: [-WALL, -WALL, -WALL], max: [W + WALL, D + WALL, 0] },
    { type: "box", name: "wall left", min: [-WALL, -WALL, 0], max: [0, D + WALL, H] },
    { type: "box", name: "wall right", min: [W, -WALL, 0], max: [W + WALL, D + WALL, H] },
    { type: "box", name: "wall front", min: [0, -WALL, 0], max: [W, 0, H] },
    { type: "box", name: "wall back", min: [0, D, 0], max: [W, D + WALL, H] },
  ];
  STANDOFF_HOLE.forEach((hole, i) => {
    const [x, y] = inEnclosure(HOLES[hole]!);
    const [dx, dy] = v.shift[i + 1] ?? [0, 0];
    solids.push({ type: "cylinder", name: `standoff ${i + 1}`, base: [x + dx, y + dy, 0], radius: STANDOFF.r, height: STANDOFF.h });
  });
  return solids;
}

function lidSolids(v: Variant): Solid[] {
  const [W, D] = INNER;
  return [{ type: "box", name: "lid", min: [-WALL, -WALL, v.lidZ], max: [W + WALL, D + WALL, v.lidZ + WALL] }];
}

const near = (a: number, b: number, tol = 0.01) => Math.abs(a - b) <= tol;

function only(faces: FaceFit[], what: string, ok: (f: FaceFit) => boolean): FaceFit {
  const hits = faces.filter(ok);
  if (hits.length !== 1) throw new Error(`fixture: expected one face for ${what}, found ${hits.length}`);
  return hits[0]!;
}

function ref(item: string, body: string, name: string, role: NamedRef["role"], faces: FaceFit[]): NamedRef {
  const id = `ref-${item}-${name.toLowerCase().replace(/[^a-z0-9]+/g, "-")}`;
  return { id, kind: "named-ref", is: { ref: id }, name, aliases: [], body, role, geometry: geometryOf(faces), faces: faces.map(fingerprintOf), provenance: PROV, ...({ about: [{ subject: `body:${body}` }] } as object) } as NamedRef;
}

const json = (v: unknown) => JSON.stringify(v, null, 2) + "\n";

export interface FixtureResult {
  out: string;
  boardStep: boolean;
  files: string[];
}

/** Every cell of the fixture is in one project, "ECC83 preamp" (Zhinü D0364): its items' paths are rewritten from products/<item> to projects/ecc83-pp/<item>. */
const IN_PROJECT = new Map<string, string>([["ecc83-pp", "ecc83-pp"], ...VARIANTS.flatMap((v) => [[v.id, "ecc83-pp"], [v.assembly.id, "ecc83-pp"]] as [string, string][])]);

/**
 * Where the builder puts the board STEP made by kicad-cli, relative to the knowledge base: generated from the GPL
 * board, so never committed. It must stay under a folder `fixtures/niulang/.gitignore` ignores (a test checks it):
 * the one written on 2026-11-25 under the old `products/` name stayed behind, untracked, when the fixture moved to
 * `projects/` and the ignore line moved with it (batch 29 c2).
 */
export const BOARD_STEP_PATH = rewriteItemPaths(layoutStepPath("products/ecc83-pp"), IN_PROJECT);

/** Write the fixture knowledge base into `out` (replaced). `kicadCli: false` skips the board STEP. */
export async function buildFixture(out: string, opts: { kicadCli?: boolean; pcb?: string } = {}): Promise<FixtureResult> {
  const pcb = opts.pcb ?? ECC83_PCB;
  rmSync(out, { recursive: true, force: true });
  const files: string[] = [];
  // Written as products/<item> below, put in projects/ecc83-pp/<item> (IN_PROJECT).
  const inProject = IN_PROJECT;
  const put = (relIn: string, textIn: string | Uint8Array) => {
    const rel = rewriteItemPaths(relIn, inProject);
    const text = typeof textIn === "string" ? rewriteItemPaths(textIn, inProject) : textIn;
    const abs = join(out, rel);
    mkdirSync(dirname(abs), { recursive: true });
    writeFileSync(abs, text);
    files.push(rel);
  };
  for (const [p, t] of Object.entries(newKbFiles("ECC83 in an enclosure (Niulang Phase 0 demo)"))) put(p, p === "_kb/ownership.md" ? withNiulangRules(t) : t);
  const cell = (id: string, title: string, body: string, more: { partNumber?: string; revision?: string } = {}) =>
    put(cellReadmePath(`products/${id}`), frontMatterText({ ...newCellNode({ id, title, ...more }), provenance: { ...PROV, date: AT, verification: { level: "unverified" } } }, body));
  put("README.md", `# ECC83 in an enclosure: Niulang's Phase 0 demo knowledge base

Written by \`fixtures/niulang/build.ts\` (Niulang D0010); don't edit by hand, change the builder.

- \`products/ecc83-pp/\`: the board, read in place from KiCad's demo (${pcb}; GPL, so never copied here)
- \`products/ecc83-enclosure/\`, \`products/ecc83-enclosure-bad/\`: two enclosures written by Niulang's STEP writer
- \`products/ecc83-in-enclosure/\`, \`products/ecc83-in-bad-enclosure/\`: the board in each, with the mounting interfaces

Ask: does the board fit, and what's on the other side of P5? \`pnpm niulang fit <this folder> ecc83-in-bad-enclosure\`, \`pnpm niulang across <this folder> ecc83-in-enclosure P5\`.
`);
  // The project's node in its README (e8): main is the top cell, the board in its (good) enclosure.
  const project = { ...projectNode("ecc83-pp", "ECC83 preamp", VARIANTS[0]!.assembly.id, "claude-opus-5-5", AT, "the fixture's one project: the board, its two enclosures and the board in each"), schemaVersion: 2 };
  put("projects/ecc83-pp/README.md", frontMatterText(project, "# ECC83 preamp\n\nThe ECC83 board, a good and a bad enclosure for it, and the board in each.\n"));
  put("projects/ecc83-pp/AGENTS.md", "# Agents: the ECC83 preamp project\n\n- The -bad cells (ecc83-enclosure-bad, ecc83-in-bad-enclosure) are wrong on purpose (a test case for the fit check): don't fix them.\n");
  // The board's machine path stays on this machine (e8: no absolute paths in shared files).
  put(KB_LOCAL_CELLS, json({ "ecc83-pp": { board: { kicadPcb: pcb } } }));

  // The board item.
  cell("ecc83-pp", "ECC83 push-pull preamp board", `# ECC83 push-pull preamp board

KiCad's ecc83 demo board, read in place from \`${pcb}\` (GPL; not copied; the path is this machine's, in \`${KB_LOCAL_CELLS}\`). \`views/layout/derived/board.step\` is made from it by \`kicad-cli pcb export step\` when the builder runs and is not committed.
`, { partNumber: "ECC83-PP", revision: "A" });
  // Knowledge files are one node per line (Qixi Q0012): the cell's knowledge.jsonl (a height spans its views).
  put("products/ecc83-pp/knowledge/knowledge.jsonl", knowledgeText({
    "fact-ecc83-u1-height": {
      id: "fact-ecc83-u1-height",
      kind: "fact",
      title: "U1 (the ECC83 valve) stands 56 mm above the board",
      text: "Seated valve about 49 mm plus a PCB socket of about 7 mm. A fixture value for the demo, not from a datasheet.",
      about: [{ footprint: "ecc83-pp/U1", alias: "U1" }, { item: "ecc83-pp", alias: "ECC83 push-pull preamp board", context: true }],
      claims: { "height-mm": 56 },
      provenance: { by: "claude-opus-5-5", date: AT, origin: "ai", verification: { level: "unverified" } },
    },
  }));
  let boardStep = false;
  if (opts.kicadCli !== false && existsSync(pcb) && hasKicadCli()) {
    const stepRel = layoutStepPath("products/ecc83-pp");
    const step = join(out, BOARD_STEP_PATH);
    mkdirSync(dirname(step), { recursive: true });
    // The demo board names its models `${KICAD6_3DMODEL_DIR}/….wrl` (batch 19, found 2026-11-30): kicad-cli doesn't
    // define that variable and the installed library has only `.step` files, so the board came out with no parts. A
    // temporary copy names the `.step` files (not kept: the board is GPL), and the variables are defined for kicad-cli.
    const models = process.env["KICAD9_3DMODEL_DIR"] ?? "/usr/share/kicad/3dmodels";
    const tmp = join(dirname(step), ".ecc83-pp.tmp.kicad_pcb");
    writeFileSync(tmp, readFileSync(pcb, "utf8").replace(/\.wrl"/g, '.step"'));
    try {
      const vars = ["KICAD6_3DMODEL_DIR", "KICAD7_3DMODEL_DIR", "KICAD8_3DMODEL_DIR", "KICAD9_3DMODEL_DIR"].flatMap((v) => ["--define-var", `${v}=${models}`]);
      runKicadCliSync(["pcb", "export", "step", ...vars, "--subst-models", "-f", "-o", step, tmp], { stdio: "ignore" });
    } finally {
      rmSync(tmp, { force: true });
    }
    const r = await readStep(step);
    put(`${stepRel}.json`, json({ id: "body-ecc83-pp-board", kind: "mechanical-body", schemaVersion: 1, is: { body: "body-ecc83-pp-board" }, title: "ECC83 board (from kicad-cli)", units: "mm", stepHash: r.hash, about: [{ item: "ecc83-pp" }], provenance: { ...PROV, origin: "tool", note: "kicad-cli pcb export step of the KiCad demo board" } }));
    files.push(BOARD_STEP_PATH);
    boardStep = true;
  }

  for (const v of VARIANTS) {
    const dir = `products/${v.id}`;
    cell(v.id, v.title, `# ${v.title}\n\nBase (floor, walls, four standoffs) and lid, written by Niulang's STEP writer (Niulang D0010). Lid's inside at z ${v.lidZ} mm.${v.shift[3] ? " Standoff 3 is 0.6 mm off its hole, and the lid is too low for the valve U1: the bad case." : ""}\n`, { partNumber: v.id.toUpperCase(), revision: "A" });
    put(cellFilePath(dir, "README.md"), "# Mechanical\n\n`imported/base.step` and `imported/lid.step` with their sidecars (the body nodes), and `3d.jsonl`: the named references on them (Niulang D0003, D0009; the file's shape is Niulang 0226).\n");
    const refs: Record<string, NamedRef> = {};
    for (const [body, solids, title] of [["base", baseSolids(v), `${v.title}: base`], ["lid", lidSolids(v), `${v.title}: lid`]] as const) {
      const text = writeStep(`${v.id}-${body}`, solids);
      const r = await readStep(new TextEncoder().encode(text));
      put(importedStepPath(dir, body), text);
      const bodyId = `body-${v.id}-${body}`;
      put(`${importedStepPath(dir, body)}.json`, json({ id: bodyId, kind: "mechanical-body", schemaVersion: 1, is: { body: bodyId }, title, units: "mm", stepHash: r.hash, about: [{ item: v.id }], provenance: PROV }));
      if (body === "base") {
        STANDOFF_HOLE.forEach((hole, i) => {
          const [x, y] = inEnclosure(HOLES[hole]!);
          const [dx, dy] = v.shift[i + 1] ?? [0, 0];
          const side = only(r.faces, `standoff ${i + 1}`, (f) => f.surface === "cylinder" && near(f.axisPoint![0], x + dx) && near(f.axisPoint![1], y + dy));
          const x1 = ref(v.id, bodyId, `Standoff ${i + 1}`, "mount", [side]);
          refs[x1.id] = x1;
        });
        const [W, D] = INNER;
        const walls: [string, Vec3, (f: FaceFit) => boolean][] = [
          ["Inner wall left", [1, 0, 0], (f) => near(f.centroid[0], 0)],
          ["Inner wall right", [-1, 0, 0], (f) => near(f.centroid[0], W)],
          ["Inner wall front", [0, 1, 0], (f) => near(f.centroid[1], 0)],
          ["Inner wall back", [0, -1, 0], (f) => near(f.centroid[1], D)],
        ];
        for (const [name, n, at] of walls) {
          const f = only(r.faces, name, (x) => x.surface === "plane" && x.normal![0] * n[0] + x.normal![1] * n[1] + x.normal![2] * n[2] > 0.999 && at(x) && x.centroid[2] > 0);
          const x1 = ref(v.id, bodyId, name, "clearance-face", [f]);
          refs[x1.id] = x1;
        }
      } else {
        const f = only(r.faces, "lid inner face", (x) => x.surface === "plane" && x.normal![2] < -0.999);
        const x1 = ref(v.id, bodyId, "Lid inner face", "clearance-face", [f]);
        refs[x1.id] = x1;
      }
    }
    put(cellFilePath(dir, "refs.json"), encodeView3d(cellFilePath(dir, "refs.json"), Object.values(refs)).text);

    // The assembly: the board on the standoffs, the enclosure where it was drawn.
    const a = v.assembly;
    const adir = `products/${a.id}`;
    cell(a.id, a.title, `# ${a.title}\n\nThe ECC83 board on the standoffs of ${v.title}; \`knowledge/knowledge.jsonl\` says which hole sits on which standoff.\n`);
    put(cellFilePath(adir, "assembly.json"), encodeView3d(cellFilePath(adir, "assembly.json"), [{
      id: `asm-${a.id}`,
      kind: "assembly",
      schemaVersion: 1,
      instances: [
        { id: "board", item: "ecc83-pp", alias: "ECC83 board", transform: { translate: BOARD_AT, rotate: [0, 0, 0, 1] } },
        { id: "enclosure", item: v.id, alias: v.title, transform: { translate: [0, 0, 0], rotate: [0, 0, 0, 1] } },
      ],
      provenance: PROV,
    }]).text);
    const ifaces: Record<string, unknown> = {};
    STANDOFF_HOLE.forEach((hole, i) => {
      const r = refs[`ref-${v.id}-standoff-${i + 1}`]!;
      const id = `if-${a.id}-${hole.toLowerCase()}`;
      ifaces[id] = {
        id,
        kind: "interface",
        interface: "mounting",
        title: `${hole} on ${r.name}`,
        sides: [{ side: "board", item: "ecc83-pp", ref: hole }, { side: "mechanical", item: v.id, namedRef: r.id }],
        tolerance: 0.2,
        about: [{ footprint: `ecc83-pp/${hole}`, alias: hole }, { ref: r.id, alias: r.name }, { item: "ecc83-pp", alias: "ECC83 push-pull preamp board" }, { item: v.id, alias: v.title }],
        provenance: PROV,
      };
    });
    put(`${adir}/knowledge/knowledge.jsonl`, knowledgeText(ifaces));
  }
  return { out, boardStep, files };
}

/** The shipped `_kb/ownership.md` (`starter`, from newKbFiles) with Niulang's kinds' homes added (also used by tests that
 * run Niulang in block mode, Qixi Q0027). */
export function withNiulangRules(starter: string): string {
  // Niulang's kinds get their homes too (Zhinü D0108 §6), next to the starter's rules; library cells' too (Qixi Q0027).
  return starter.replace(/rules:\n/, `rules:
  - kinds: [cell, item]
    home: ["projects/*/*/README.md", "libraries/*/*/README.md"]
    owner: whoever owns the cell
  - kinds: [mechanical-body, named-ref, assembly, mate, clash-settings, exploded-view]
    home: ["projects/**/views/3d/**", "libraries/**/views/3d/**", "projects/**/views/assembly/**", "libraries/**/views/assembly/**", "projects/**/views/layout/derived/**", "libraries/**/views/layout/derived/**"]
    owner: mechanical engineering
  - kinds: [interface]
    home: ["projects/**/knowledge/knowledge.jsonl", "libraries/**/knowledge/knowledge.jsonl"]
    owner: mechanical and electronics together
  - kinds: [intent, decision]
    home: ["projects/**/knowledge/**", "libraries/**/knowledge/**"]
    owner: whoever designs the item (the person's words, Niulang D0099)
`);
}

/** Found without running it: kicad-cli rewrites its settings on every run (batch 41 f1). */
export function hasKicadCli(): boolean {
  return kicadCliInstalled();
}

export const readText = (p: string) => readFileSync(p, "utf8");
