/**
 * Portability check (D0019): the core and KiCad packages must run in a
 * browser / phone web app, not just in Node.
 *
 * 1. Bundle them for the browser with Vite. No Node built-ins may be pulled in.
 * 2. Run the bundle in a bare JavaScript sandbox (node:vm) with *no* Node
 *    globals: no process, require, Buffer, fs, or even structuredClone.
 * 3. It must compute the same nets as the normal Node run.
 */
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import vm from "node:vm";
import { computeNetlist } from "@zhinu/core";
import { importKicadSchematic } from "@zhinu/kicad-io";
import { netPins, writeGds } from "@zhinu/board";
import { importFabPackage } from "@zhinu/board/fab";
import { gf180DemoLayout } from "@zhinu/board/testing";
import { importKicadLayout, writeKicadPcb } from "@zhinu/kicad-io";
import { importKicadPcb } from "@zhinu/kicad-io";
import { build, type Rollup } from "vite";
import { expect, it } from "vitest";

const REPO = join(import.meta.dirname, "../..");
const DESIGN = join(REPO, "fixtures/kicad/reused_sheet");

it("bundles for the browser and runs with no Node globals", async () => {
  const entry = `
    import { computeNetlist } from "@zhinu/core";
    import { importKicadSchematic, exportKicadSchematic, importKicadPcb } from "@zhinu/kicad-io";
    import { buildScene, sceneToSvg } from "@zhinu/render";
    import { netPins } from "@zhinu/board";
    import { importFabPackage } from "@zhinu/board/fab";
    export function runBoard(text) {
      const board = importKicadPcb(text, "tiny.kicad_pcb");
      return [...netPins(board)].map(([net, pins]) => net + ": " + pins.join(" "));
    }
    import { importKicadLayout, writeKicadPcb } from "@zhinu/kicad-io";
    import { writeGds, readGds, GF180MCU } from "@zhinu/board";
    import { gf180DemoLayout } from "@zhinu/board/testing";
    // An entry of its own, so nothing else here would reach it.
    export * as parasitics from "@zhinu/board/parasitics";
    export * as fabFiles from "@zhinu/board/fab";
    export * as boardFiles from "@zhinu/kicad-io/board-files";
    export function layout(text) {
      const db = importKicadLayout(text, "tiny.kicad_pcb");
      const gds = writeGds(gf180DemoLayout()).bytes;
      const back = readGds(gds, { technology: GF180MCU });
      return { pcb: writeKicadPcb(db).text, gdsBytes: gds.length, cells: back.cells.map((c) => c.name).sort() };
    }
    export function fab(files) {
      const board = importFabPackage(files.map((f) => ({ name: f.name, data: new Uint8Array(f.bytes) })));
      return { pads: board.footprints.reduce((n, fp) => n + fp.pads.length, 0), nets: [...netPins(board)].map(([n, p]) => n + ": " + p.join(" ")), warnings: board.warnings };
    }
    export async function run(files) {
      const project = await importKicadSchematic("reused_sheet.kicad_sch", async (f) => files[f]);
      const exported = exportKicadSchematic(project);
      const svg = sceneToSvg(buildScene(project));
      return { nets: computeNetlist(project).nets.map((n) => n.name + ": " + n.nodes.map((x) => x.ref + "." + x.pin).join(" ")), exportedFiles: Object.keys(exported), svgLength: svg.length };
    }`;

  const out = (await build({
    root: REPO,
    logLevel: "silent",
    configFile: false,
    plugins: [{
      name: "entry",
      resolveId: (id) => (id === "virtual:zhinu-entry" ? "\0virtual:zhinu-entry" : null),
      load: (id) => (id === "\0virtual:zhinu-entry" ? entry : null),
    }],
    build: {
      write: false,
      minify: false,
      target: "es2022",
      rollupOptions: {
        input: "virtual:zhinu-entry",
        preserveEntrySignatures: "exports-only",
        output: { format: "iife", name: "zhinu" },
        // Fail loudly if anything reaches for a Node built-in.
        external: (id) => {
          if (/^node:|^(fs|path|os|crypto|child_process|util|buffer|stream)$/.test(id)) throw new Error(`Portable code imports Node module "${id}"`);
          return false;
        },
      },
    },
  })) as Rollup.RollupOutput | Rollup.RollupOutput[];
  const code = (Array.isArray(out) ? out[0]! : out).output.find((o) => o.type === "chunk")!.code;

  // Bare sandbox: only standard JavaScript built-ins (plus console for debugging).
  const sandbox = vm.createContext({ console });
  for (const name of ["process", "require", "Buffer", "structuredClone", "global"]) {
    expect(vm.runInContext(`typeof ${name}`, sandbox), `${name} must not exist in the sandbox`).toBe("undefined");
  }
  vm.runInContext(code, sandbox);
  const files = Object.fromEntries(["reused_sheet.kicad_sch", "stage.kicad_sch"].map((f) => [f, readFileSync(join(DESIGN, f), "utf8")]));
  const fromSandbox = (await vm.runInContext("zhinu.run", sandbox)(files)) as { nets: string[]; exportedFiles: string[]; svgLength: number };

  // Same answer as the normal Node run.
  const project = await importKicadSchematic("reused_sheet.kicad_sch", async (f) => files[f]!);
  const expected = computeNetlist(project).nets.map((n) => `${n.name}: ${n.nodes.map((x) => `${x.ref}.${x.pin}`).join(" ")}`);
  expect(fromSandbox.nets).toEqual(expected);
  expect(fromSandbox.exportedFiles.sort()).toEqual(["reused_sheet.kicad_sch", "stage.kicad_sch"]);
  expect(fromSandbox.svgLength).toBeGreaterThan(1000); // the renderer runs without Node too

  // Board import (D0064) runs without Node too.
  const pcb = readFileSync(join(REPO, "fixtures/board/tiny/tiny.kicad_pcb"), "utf8");
  const boardNets = vm.runInContext("zhinu.runBoard", sandbox)(pcb) as string[];
  expect(boardNets).toEqual([...netPins(importKicadPcb(pcb, "tiny.kicad_pcb"))].map(([net, pins]) => `${net}: ${pins.join(" ")}`));
  expect(boardNets.length).toBe(3);
  // The layout database (D0247): KiCad board in and out, GDS out and in, without Node.
  const lay = vm.runInContext("zhinu.layout", sandbox)(pcb) as { pcb: string; gdsBytes: number; cells: string[] };
  expect(lay.pcb).toBe(writeKicadPcb(importKicadLayout(pcb, "tiny.kicad_pcb")).text);
  expect(lay.gdsBytes).toBe(writeGds(gf180DemoLayout()).bytes.length);
  expect(lay.cells).toEqual(["contact", "gf180_demo", "nmos_demo"]);
  // The fab-package readers (D0065): Gerber X2, Excellon, IPC-D-356, pick-and-place.
  const fabFiles = [
    { name: "t-F_Cu.gtl", text: "%TF.FileFunction,Copper,L1,Top*%\n%FSLAX46Y46*%\n%MOMM*%\n%TA.AperFunction,SMDPad,CuDef*%\n%ADD10R,1X0.8*%\n%TD*%\nD10*\n%TO.P,R1,1*%\n%TO.N,VCC*%\nX1000000Y-1000000D03*\n%TO.P,R1,2*%\n%TO.N,µOUT*%\nX3000000Y-1000000D03*\n%TD*%\nM02*\n" },
    { name: "t.drl", text: "M48\nMETRIC\nT1C0.3\n%\nT1\nX5.0Y-5.0\nM30\n" },
    { name: "t.ipc", text: "P  UNITS CUST 1\n327VCC              R1    -1          A01X+001000Y+001000X1000Y0800R000S2\n999\n" },
    { name: "t-pos.csv", text: "Ref,Val,Package,PosX,PosY,Rot,Side\nR1,10k,R_0603,2,-1,0,top\n" },
  ];
  const bytes = fabFiles.map((f) => ({ name: f.name, bytes: [...new TextEncoder().encode(f.text)] }));
  const fabSandbox = vm.runInContext("zhinu.fab", sandbox)(bytes) as { pads: number; nets: string[]; warnings: string[] };
  const fabNode = importFabPackage(bytes.map((f) => ({ name: f.name, data: new Uint8Array(f.bytes) })));
  expect(fabSandbox.pads).toBe(2);
  expect(fabSandbox.nets).toEqual([...netPins(fabNode)].map(([n, p]) => `${n}: ${p.join(" ")}`));
  expect(fabSandbox.nets).toContain("µOUT: R1.2"); // UTF-8 decoded without TextDecoder
  expect(fabSandbox.warnings).toEqual(fabNode.warnings);
}, 30_000); // bundling takes ~4 s alone, longer on a busy machine

/**
 * The knowledge base engine (D0109) belongs to no tool: it must not import
 * any editor package, and it must run with no Node globals like the core.
 */
it("the knowledge base engine imports no editor package and runs with no Node globals", async () => {
  const kbDir = join(REPO, "packages/kb");
  const pkg = JSON.parse(readFileSync(join(kbDir, "package.json"), "utf8")) as { dependencies?: Record<string, string> };
  expect(Object.keys(pkg.dependencies ?? {}).filter((d) => d.startsWith("@zhinu/")), "packages/kb must not depend on Zhinü packages").toEqual([]);
  for (const f of readdirSync(join(kbDir, "src"))) {
    if (!f.endsWith(".ts")) continue;
    const imports = [...readFileSync(join(kbDir, "src", f), "utf8").matchAll(/from\s+["']([^"']+)["']/g)].map((m) => m[1]!);
    expect(imports.filter((i) => i.startsWith("@zhinu/")), `packages/kb/src/${f} imports an editor package`).toEqual([]);
  }

  const entry = `
    import { buildIndex, summarize } from "@zhinu/kb";
    export async function run(files) {
      const entries = Object.keys(files).map((path) => ({ path, size: files[path].length, stamp: String(files[path].length) }));
      const index = await buildIndex(entries, async (p) => files[p]);
      return { edges: index.edges, summary: summarize(index) };
    }`;
  const out = (await build({
    root: REPO, logLevel: "silent", configFile: false,
    plugins: [{ name: "entry", resolveId: (id) => (id === "virtual:kb-entry" ? "\0virtual:kb-entry" : null), load: (id) => (id === "\0virtual:kb-entry" ? entry : null) }],
    build: {
      write: false, minify: false, target: "es2022",
      rollupOptions: {
        input: "virtual:kb-entry", preserveEntrySignatures: "exports-only", output: { format: "iife", name: "kb" },
        external: (id) => {
          if (/^node:|^(fs|path|os|crypto|child_process|util|buffer|stream)$/.test(id)) throw new Error(`Portable code imports Node module "${id}"`);
          return false;
        },
      },
    },
  })) as Rollup.RollupOutput | Rollup.RollupOutput[];
  const code = (Array.isArray(out) ? out[0]! : out).output.find((o) => o.type === "chunk")!.code;
  const sandbox = vm.createContext({ console });
  vm.runInContext(code, sandbox);
  const files: Record<string, string> = {
    "a.md": "---\nid: a\nabout: [{net: n1, alias: VIN}]\n---\n# A\n",
    "b.md": "# B\n\nVIN droops; see [a](a.md \"a\").\n",
    "c.json": JSON.stringify({ x: { id: "x1", about: { unit: "7" } } }),
  };
  const fromSandbox = JSON.parse(JSON.stringify(await vm.runInContext("kb.run", sandbox)(files))) as { edges: unknown[] };
  const { buildIndex } = await import("@zhinu/kb");
  const entries = Object.keys(files).map((path) => ({ path, size: files[path]!.length, stamp: String(files[path]!.length) }));
  const node = await buildIndex(entries, async (p) => files[p]!);
  expect(fromSandbox.edges).toEqual(JSON.parse(JSON.stringify(node.edges)));
  expect(fromSandbox.edges.length).toBeGreaterThan(2);
}, 30_000);
