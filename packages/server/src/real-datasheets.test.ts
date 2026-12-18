/**
 * Item 2's "done" on real makers' datasheets (D0238, D0242, D0244): TI's
 * TLV733P (SOT-23-5 LDO) and TPS65131 (VQFN-24 4 × 4 with thermal pad).
 * Plain code reads the pin table and the revision; the package outlines
 * print their dimensions on the drawing, so an agent enters them (as
 * fixtures/datasheets/real/entries.json records, each with the box of its
 * label on the page); then the footprint is generated, read back by
 * kicad-cli and compared with KiCad's library footprint of the package.
 * Skips without the PDFs (scripts/fetch-test-datasheets.sh) or kicad-cli.
 */
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { type Actor, connectSession, type DatasheetOp, type DsRef, type PdfTextItem } from "@zhinu/core";
import { newKbFiles } from "@zhinu/kb";
import { initKb } from "@zhinu/kb-host";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { compareFootprints, generateLandPattern } from "@zhinu/core";
import { parseFootprint } from "@zhinu/kicad-io";
import { pdfTextItems } from "./datasheet.ts";
import { kicadFootprintDir } from "./export.ts";
import { serve } from "./index.ts";
process.env.ZHINU_AGENT_EDITS = "propose"; // written for Manual mode (D0041); Auto, the default since D0380, has its own tests

const WS = mkdtempSync(join(tmpdir(), "zhinu-kb-"));
initKb(WS, newKbFiles("real datasheets"));
process.env.ZHINU_KB = WS;
process.env.ZHINU_CONFIG_DIR = mkdtempSync(join(tmpdir(), "zhinu-cfg-"));
process.env.ZHINU_FEATURES = "core";
process.env.ZHINU_CACHE_DIR = mkdtempSync(join(tmpdir(), "zhinu-cache-"));

const DIR = process.env.ZHINU_TEST_DATASHEETS ?? join(homedir(), ".cache/zhinu/test-datasheets");
interface Entry { symbol: string; min?: string; nom?: string; max?: string; value?: string; labels: string[]; y?: number }
interface Part { mpn: string; url: string; file: string; sha256: string; revision: string; date: string; drawing: { package: string; page: number; title: string; landPage: number }; dims: Entry[]; land: Entry[]; kicad: string }
const ENTRIES = JSON.parse(readFileSync(join(import.meta.dirname, "../../../fixtures/datasheets/real/entries.json"), "utf8")) as { parts: Part[] };
const have = (p: Part) => existsSync(join(DIR, p.file)) && createHash("sha256").update(readFileSync(join(DIR, p.file))).digest("hex") === p.sha256;
const kicadCli = (() => {
  try {
    execFileSync("kicad-cli", ["version"], { stdio: "ignore" });
    return true;
  } catch {
    return false;
  }
})();
const agent: Actor = { kind: "agent", id: "ds-real", model: "claude-opus-5-5", provider: "anthropic", onBehalfOf: "Ben" };

let url = "";
let close: () => void;
beforeAll(async () => {
  const http = await serve(0, { fixtures: join(import.meta.dirname, "../../../fixtures/kicad") });
  url = `ws://127.0.0.1:${(http.address() as AddressInfo).port}/rpc`;
  close = () => http.close();
});
afterAll(() => close());

/** The box of the labels on a page (their text items), as the dimension's ref. */
function refOf(items: PdfTextItem[], page: number, labels: string[], y?: number): DsRef | undefined {
  // Within 14 pt of the label's line when given (a number printed twice on the page).
  items = items.filter((i) => i.page === page && (y === undefined || Math.abs(i.y + i.h / 2 - y) < 14));
  const hits = items.filter((i) => i.page === page && labels.some((l) => i.str.trim() === l || i.str.trim().replace(/\s+/g, "") === l.replace(/\s+/g, "")));
  const use = hits.length ? hits : items.filter((i) => i.page === page && labels.some((l) => i.str.includes(l)));
  if (!use.length) return undefined;
  const x0 = Math.min(...use.map((i) => i.x)), y0 = Math.min(...use.map((i) => i.y)), x1 = Math.max(...use.map((i) => i.x + i.w)), y1 = Math.max(...use.map((i) => i.y + i.h));
  return { page, x: Math.round(x0 * 100) / 100, y: Math.round(y0 * 100) / 100, w: Math.round((x1 - x0) * 100) / 100, h: Math.round((y1 - y0) * 100) / 100 };
}

describe.skipIf(!kicadCli)("real datasheets: symbol and footprint from TI's TLV733P and TPS65131 (D0238 done)", () => {
  for (const part of ENTRIES.parts) {
    it.skipIf(!have(part))(`${part.mpn}: pins and revision by plain code, the drawing entered by an agent, footprint checked by KiCad and compared with ${part.kicad}`, async () => {
      const a = await connectSession(url, agent, WebSocket as never);
      await a.call("cell.open", { id: "fixture/rc_filter" });
      const bytes = readFileSync(join(DIR, part.file));
      const r = await a.call("datasheet.read", { base64: bytes.toString("base64"), name: part.file, mpn: part.mpn, manufacturer: "Texas Instruments" });
      const d = r.datasheet;
      expect(d.source).toMatchObject({ revision: part.revision, date: part.date });
      expect(d.packages).toContain(part.drawing.package);
      expect(d.drawings).toEqual([]); // the outline is a drawing, not a table
      // The agent enters what's on the drawing, each number with the box of its label.
      const { items } = await pdfTextItems(new Uint8Array(bytes));
      const ops: DatasheetOp[] = [{ op: "addDrawing", package: part.drawing.package, page: part.drawing.page, title: part.drawing.title }];
      for (const x of part.dims) {
        const ref = refOf(items, part.drawing.page, x.labels, x.y);
        expect(ref, `${x.symbol}: labels ${x.labels.join(", ")} on page ${part.drawing.page}`).toBeDefined();
        ops.push({ op: "setDim", drawing: "d1", symbol: x.symbol, set: { ...(x.min ? { min: x.min } : {}), ...(x.nom ? { nom: x.nom } : {}), ...(x.max ? { max: x.max } : {}) }, ref: ref! });
      }
      for (const x of part.land) {
        const ref = refOf(items, part.drawing.landPage, x.labels, x.y);
        expect(ref, `land ${x.symbol}`).toBeDefined();
        ops.push({ op: "setLand", drawing: "d1", symbol: x.symbol, value: x.value!, ref: ref! });
      }
      const edited = (await a.call("datasheet.edit", { mpn: part.mpn, ops, why: "dimensions read off the package outline drawing" })).datasheet;
      expect(edited.drawings[0]!.dims.every((x) => x.by.kind === "agent" && x.ref?.page === part.drawing.page)).toBe(true);
      expect(edited.edits.at(-1)).toMatchObject({ origin: "ai" });

      const { proposal: p } = await a.call("datasheet.footprint.propose", { mpn: part.mpn });
      // KiCad's own reader: loads and re-saves it with the same pads.
      expect(p.checks.find((c) => c.id === "kicad")!, p.checks.map((c) => c.message).join("; ")).toMatchObject({ ok: true });
      expect(p.checks.filter((c) => !c.ok && c.level === "error")).toEqual([]);
      // Every number traceable to a page.
      for (const t of p.footprint.trace) expect(t.from.length && t.from.every((f) => f.ref?.page), t.what).toBeTruthy();
      // KiCad's library footprint: same pads within 0.1 mm, or the differences are the ones explained below.
      const k = p.crossCheck!.sides.find((s) => s.source === "kicad")!;
      expect(k.name).toBe(part.kicad);
      expect(k.rotation).toBe(0);
      const errors = k.differences.filter((x) => x.level === "error");
      expect(errors, k.summary).toEqual([]);
      for (const x of k.differences) expect(["size", "position"], x.message).toContain(x.what);
      expect(Math.max(0, ...k.differences.map((x) => x.delta ?? 0)), k.summary).toBeLessThanOrEqual(0.3);
      console.log(`${part.mpn}: ${k.name}: ${k.summary}${k.differences.length ? ` (${k.differences.slice(0, 3).map((x) => x.message).join("; ")})` : ""}`);
      // Why they differ: TI's recommended land pattern (used, the datasheet first) has shorter pads than IPC-7351B
      // nominal. The same dimensions through IPC alone land within 0.1 mm of KiCad's footprint.
      const dir = kicadFootprintDir();
      if (dir) {
        const ipc = generateLandPattern({ package: part.drawing.package, dims: edited.drawings[0]!.dims.map((x) => ({ symbol: x.symbol, ...(x.min ? { min: Number(x.min) } : {}), ...(x.nom ? { nom: Number(x.nom) } : {}), ...(x.max ? { max: Number(x.max) } : {}) })) });
        const [lib, name] = part.kicad.split(":") as [string, string];
        const theirs = parseFootprint(readFileSync(join(dir, `${lib}.pretty`, `${name}.kicad_mod`), "utf8"))!.pads.filter((x) => x.number !== "");
        expect(compareFootprints(ipc.pads, theirs, { source: "kicad", name: part.kicad }).differences).toEqual([]);
        expect(p.checks.find((c) => c.id === "land-vs-ipc-x")!.message).toMatch(/datasheet's land pattern/);
      }
      // The symbol from the pin table, for the same package.
      const sym = (await a.call("datasheet.symbol.propose", { mpn: part.mpn, package: part.drawing.package })).proposal;
      console.log(`${part.mpn} symbol checks: ${sym.checks.map((c) => `${c.ok ? "ok" : c.level}: ${c.message}`).join("; ")}`);
      expect(sym.checks.find((c) => c.id === "kicad")!.ok).toBe(true);
      a.close();
    }, 180_000);
  }
});
