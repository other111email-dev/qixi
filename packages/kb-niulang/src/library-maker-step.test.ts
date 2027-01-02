/**
 * The maker's STEP is a library cell's 3D model; no second copy (batch 37 s4, Niulang 0236), through the session with the
 * real engine, on made-up parts in a throwaway knowledge base (ownership in block mode, as library-cells.test.ts).
 *
 * - `niulang.library.add` on a library cell whose maker STEP is in `views/3d/imported/` (`models3d.add`, source
 *   `manufacturer`) writes no `<cell>-3d.step`: the maker's file is the model; again, nothing changes.
 * - Without a maker STEP, Niulang's own is written (`<cell>-3d.step`); a maker STEP brought in later replaces it as the
 *   model and Niulang's copy goes to the Qixi trash; a copy left from before s4 goes to the trash on the next add.
 * - `makerStepBad`: Niulang writes its own, the maker's file stays, its record is marked rejected with the reason; later
 *   adds keep Niulang's while the record says rejected. Said of a cell with no maker STEP: refused.
 * - A `<cell>.step` that is an earlier Niulang export (source `niulang-from-datasheet`, Ben's three cells): Niulang's own
 *   STEP is written and the earlier export goes to the trash with its record, one STEP per cell.
 * - A file that isn't a STEP, with no record: Niulang writes its own; the file is left where it is.
 */
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type NiulangSessionMethods, rectangleSketch } from "@niulang/core";
import { serverEngine } from "@niulang/engine";
import { type Actor, connectSession, loadLibrary, type Methods } from "@zhinu/core";
import { readLibraryFolderFiles } from "@zhinu/kb-host";
import { newKbFiles } from "@zhinu/kb";
import { serve } from "@zhinu/server";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { NIULANG_ADDON_ID, niulangAddon } from "./session-addon.ts";
import { withNiulangRules } from "./fixture.ts";

const blockOwnership = (shipped: string) => withNiulangRules(shipped).replace(/^mode: warn$/m, "mode: block");
const ben: Actor = { kind: "human", id: "Ben" };
type S = Methods & NiulangSessionMethods;
const sketch = (w: number, h: number) => (({ id: _i, ...s }) => s)(rectangleSketch({ id: "x", width: w, height: h }));

describe("the maker's STEP is the 3D model (batch 37 s4)", () => {
  let dir: string;
  let url: string;
  let http: Server;
  beforeAll(async () => {
    process.env.ZHINU_FEATURES = NIULANG_ADDON_ID;
    process.env.ZHINU_CONFIG_DIR = mkdtempSync(join(tmpdir(), "niulang-cfg-"));
    process.env.ZHINU_CACHE_DIR = mkdtempSync(join(tmpdir(), "niulang-cache-"));
    dir = mkdtempSync(join(tmpdir(), "niulang-maker-step-"));
    for (const [p, t] of Object.entries(newKbFiles("Maker STEP test"))) {
      mkdirSync(join(dir, p, ".."), { recursive: true });
      writeFileSync(join(dir, p), p === "_kb/ownership.md" ? blockOwnership(t) : t);
    }
    http = await serve(0, {}, { workspace: dir, addons: [niulangAddon()] });
    url = `ws://127.0.0.1:${(http.address() as AddressInfo).port}/rpc`;
  }, 60_000);
  afterAll(() => {
    serverEngine().close();
    http?.close();
    delete process.env.ZHINU_FEATURES;
    rmSync(dir, { recursive: true, force: true });
  });

  it("uses the maker's STEP, writes Niulang's only when it is missing or bad, and trashes a second copy", async () => {
    const b = await connectSession<S>(url, ben, WebSocket as never);
    try {
      const libDir = join(dir, "libraries", "parts");
      const lib = () => loadLibrary(readLibraryFolderFiles(libDir));
      const stored = (name: string) => lib().cells[name]!.views.model3d?.stored;
      const trashOf = (rel: string) => (existsSync(join(dir, "_kb", "local", "trash")) ? readdirSync(join(dir, "_kb", "local", "trash")) : []).filter((n) => existsSync(join(dir, "_kb", "local", "trash", n, "files", rel)));
      await b.call("libraries.create", { name: "parts", title: "Parts" });
      const mk = async (name: string, w: number) => {
        const c = (await b.call("libraries.addPart", { library: "parts", name, description: `Made-up bought part ${name} (test part)`, pins: [{ name: "1" }, { name: "2" }] })).cell;
        await b.call("niulang.feature.add", { item: c.id!, feature: { feature: "pad", title: "Body", sketch: sketch(w, 8), length: 5 } as never });
        return c.id!;
      };
      // A "maker's" STEP: another made-up part's export (the bytes only matter as a STEP the cell didn't make).
      const donor = await mk("DONOR", 30);
      const makerFile = (await b.call("niulang.export.mesh", { item: donor, format: "step" })).file;
      const makerPath = makerFile.startsWith("/") ? makerFile : join(dir, makerFile);
      const makerSha = createHash("sha256").update(readFileSync(makerPath)).digest("hex");
      const manufacturer = { kind: "manufacturer" as const, url: "https://example.com/m-01.step", note: "made-up test part" };

      // 1. No maker STEP: Niulang writes its own. Then the maker's arrives: it is the model, Niulang's copy to the trash.
      const m1 = await mk("M-01", 10);
      const own = await b.call("niulang.library.add", { item: m1 });
      expect(own).toMatchObject({ revised: true });
      expect(stored("M-01")!.file).toBe("M-01/views/3d/imported/M-01-3d.step");
      const copyRel = "libraries/parts/M-01.cell/views/3d/imported/M-01-3d.step";
      const copyText = readFileSync(join(dir, copyRel), "utf8");
      const brought = await b.call("models3d.add", { cell: m1, name: "m-01.step", path: makerPath, source: manufacturer });
      expect(brought.trashed).toEqual([copyRel]);
      expect(existsSync(join(dir, copyRel))).toBe(false);
      expect(readFileSync(join(dir, "_kb", "local", "trash", trashOf(copyRel)[0]!, "files", copyRel), "utf8")).toBe(copyText);
      expect(stored("M-01")).toEqual({ file: "M-01/views/3d/imported/M-01.step", hash: makerSha.slice(0, 16) });

      // 2. library.add with the maker's STEP there: no copy written, the maker's file is the model; again: unchanged.
      const withMaker = await b.call("niulang.library.add", { item: m1 });
      expect(withMaker).toMatchObject({ revised: false });
      expect(withMaker.text).toMatch(/maker's STEP/);
      expect(existsSync(join(dir, copyRel))).toBe(false);
      expect(stored("M-01")!.file).toBe("M-01/views/3d/imported/M-01.step");
      // A copy left from before s4 (the cell naming it): the next add points the cell at the maker's and trashes it.
      writeFileSync(join(dir, copyRel), copyText);
      const c0 = JSON.parse(JSON.stringify(lib().cells["M-01"]));
      await b.call("libraries.putCell", { library: "parts", cell: { ...c0, views: { ...c0.views, model3d: { stored: { file: "M-01/views/3d/imported/M-01-3d.step", hash: "0badc0de0badc0de" } } } } });
      const rev0 = lib().cells["M-01"]!.revision;
      const back = await b.call("niulang.library.add", { item: m1 });
      expect(back).toMatchObject({ revised: true, revision: rev0 + 1 });
      expect(back.text).toMatch(/Niulang wrote none/);
      expect(back.text).toMatch(/earlier copy is in the trash/);
      expect(stored("M-01")).toEqual({ file: "M-01/views/3d/imported/M-01.step", hash: makerSha.slice(0, 16) });
      expect(existsSync(join(dir, copyRel))).toBe(false);
      expect(trashOf(copyRel)).toHaveLength(2);
      expect(readFileSync(join(libDir, "M-01.cell", "views", "3d", "imported", "M-01.step"), "utf8")).toBe(readFileSync(makerPath, "utf8"));
      expect((await b.call("libraries.output", { library: "parts", cell: "M-01" })).model3d).toMatchObject({ source: "stored", file: "libraries/parts/M-01.cell/views/3d/imported/M-01.step" });
      expect(await b.call("niulang.library.add", { item: m1 })).toMatchObject({ revised: false });

      // 3. The maker's is bad: Niulang writes its own, the maker's stays, its record rejected with the reason.
      const bad = await b.call("niulang.library.add", { item: m1, makerStepBad: "in inches, 25.4 times too small" });
      expect(bad).toMatchObject({ revised: true });
      expect(bad.text).toMatch(/record marked rejected: in inches/);
      expect(stored("M-01")!.file).toBe("M-01/views/3d/imported/M-01-3d.step");
      expect(existsSync(join(libDir, "M-01.cell", "views", "3d", "imported", "M-01.step"))).toBe(true);
      const rec = JSON.parse(readFileSync(join(libDir, "M-01.cell", "views", "3d", "model3d-source.json"), "utf8"));
      expect(rec).toMatchObject({ status: "rejected", source: { kind: "manufacturer" }, sha256: makerSha });
      expect(rec.note).toMatch(/^in inches, 25.4 times too small \(said by Ben, /);
      expect(lib().cells["M-01"]!.revisions.at(-1)!.note).toMatch(/the maker's STEP being bad: in inches/);
      // Later adds keep Niulang's while the record says rejected.
      expect(await b.call("niulang.library.add", { item: m1 })).toMatchObject({ revised: false });
      expect(stored("M-01")!.file).toBe("M-01/views/3d/imported/M-01-3d.step");
      // A good maker STEP brought in again: the model again, Niulang's copy to the trash.
      const again = await b.call("models3d.add", { cell: m1, name: "m-01.step", path: makerPath, source: manufacturer });
      expect(again.record.status).toBe("candidate");
      expect(again.trashed).toEqual([copyRel]);
      expect(stored("M-01")!.file).toBe("M-01/views/3d/imported/M-01.step");

      // 4. makerStepBad with no maker STEP: refused, nothing written.
      const n0 = await mk("N-00", 12);
      await expect(b.call("niulang.library.add", { item: n0, makerStepBad: "rotated" })).rejects.toThrow(/no maker's STEP to call bad/);
      expect(existsSync(join(libDir, "N-00.cell", "views", "3d", "imported"))).toBe(false);

      // 5. An earlier Niulang export brought in by hand (Ben's three cells): Niulang's own written, the export and its
      //    record to the trash together.
      const n1 = await mk("N-01", 14);
      const n1Export = (await b.call("niulang.export.mesh", { item: n1, format: "step" })).file;
      await b.call("models3d.add", { cell: n1, name: "n-01.step", path: n1Export.startsWith("/") ? n1Export : join(dir, n1Export), source: { kind: "niulang-from-datasheet", note: "made-up test part" } });
      expect(stored("N-01")!.file).toBe("N-01/views/3d/imported/N-01.step");
      const n1Step = "libraries/parts/N-01.cell/views/3d/imported/N-01.step", n1Src = "libraries/parts/N-01.cell/views/3d/model3d-source.json";
      const n1Text = readFileSync(join(dir, n1Step), "utf8");
      const saved = await b.call("niulang.library.add", { item: n1 });
      expect(saved).toMatchObject({ revised: true });
      expect(saved.text).toMatch(/in the trash/);
      expect(stored("N-01")!.file).toBe("N-01/views/3d/imported/N-01-3d.step");
      expect(readdirSync(join(libDir, "N-01.cell", "views", "3d", "imported"))).toEqual(["N-01-3d.step"]);
      expect(existsSync(join(dir, n1Src))).toBe(false);
      const tn = trashOf(n1Step);
      expect(tn).toHaveLength(1);
      expect(existsSync(join(dir, "_kb", "local", "trash", tn[0]!, "files", n1Src))).toBe(true);
      expect(readFileSync(join(dir, "_kb", "local", "trash", tn[0]!, "files", n1Step), "utf8")).toBe(n1Text);
      expect(await b.call("niulang.library.add", { item: n1 })).toMatchObject({ revised: false });
      // The same, when the cell already names Niulang's own (p1's state): the unchanged add still trashes the export.
      writeFileSync(join(dir, n1Step), n1Text);
      writeFileSync(join(dir, n1Src), JSON.stringify({ file: n1Step, source: { kind: "niulang-from-datasheet" }, status: "candidate" }));
      const tidy = await b.call("niulang.library.add", { item: n1 });
      expect(tidy).toMatchObject({ revised: false });
      expect(tidy.text).toMatch(/earlier STEP made in Niulang is in the trash/);
      expect(readdirSync(join(libDir, "N-01.cell", "views", "3d", "imported"))).toEqual(["N-01-3d.step"]);
      expect(trashOf(n1Step)).toHaveLength(2);

      // 6. A file that isn't a STEP, with no record: Niulang writes its own; the file is left where it is.
      const n2 = await mk("N-02", 16);
      mkdirSync(join(libDir, "N-02.cell", "views", "3d", "imported"), { recursive: true });
      writeFileSync(join(libDir, "N-02.cell", "views", "3d", "imported", "N-02.step"), "not a step file\n");
      expect(await b.call("niulang.library.add", { item: n2 })).toMatchObject({ revised: true });
      expect(stored("N-02")!.file).toBe("N-02/views/3d/imported/N-02-3d.step");
      expect(readFileSync(join(libDir, "N-02.cell", "views", "3d", "imported", "N-02.step"), "utf8")).toBe("not a step file\n");
    } finally {
      b.close();
    }
  }, 240_000);
});
