/**
 * The views of a cell (Qixi Q0598): one list says what they are called; which ones a cell has is what is in its folder.
 * Ben, 2027-01-01: "any way to enforce that the views shown in library window can only be views the cell actually has?"
 */
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { dirname, join, relative } from "node:path";
import { type Actor, connectSession, GENERIC_LIBRARY, type SessionClient, STANDARD_HARDWARE_LIBRARY, VIEW_NAMES, viewWord } from "@zhinu/core";
import { newKbFiles } from "@zhinu/kb";
import { initKb, viewFolderFindings } from "@zhinu/kb-host";
import { afterAll, beforeAll, expect, it } from "vitest";
import { serve } from "./index.ts";

const REPO = join(import.meta.dirname, "../../.."), FIX = join(REPO, "fixtures"), KB = mkdtempSync(join(tmpdir(), "qixi-views-"));
const ben: Actor = { kind: "human", id: "Ben" };
let s: SessionClient, close = () => {};
const put = (rel: string, text: string) => (mkdirSync(dirname(join(KB, rel)), { recursive: true }), writeFileSync(join(KB, rel), text));

beforeAll(async () => {
  process.env["ZHINU_CONFIG_DIR"] = mkdtempSync(join(tmpdir(), "qixi-views-cfg-"));
  initKb(KB, newKbFiles("views"));
  cpSync(join(FIX, "shared-library/parts"), join(KB, "libraries/shared"), { recursive: true });
  cpSync(join(FIX, "shared-library/jlc-parts"), join(KB, "libraries/jlc-parts"), { recursive: true });
  cpSync(join(FIX, "libraries/zhinu-test"), join(KB, "libraries/zhinu-test"), { recursive: true });
  cpSync(join(FIX, "datasheets/gl55-kb17/libraries/parts"), join(KB, "libraries/parts"), { recursive: true });
  const http = await serve(0, { fixtures: join(FIX, "kicad") }, { workspace: KB });
  close = () => void http.close();
  s = await connectSession(`ws://127.0.0.1:${(http.address() as AddressInfo).port}/rpc`, ben, WebSocket as never);
}, 60_000);
afterAll(() => {
  s?.close();
  close();
  rmSync(KB, { recursive: true, force: true });
});

const has = (dir: string): string[] => (existsSync(join(KB, dir, "views")) ? readdirSync(join(KB, dir, "views")).filter((v) => readdirSync(join(KB, dir, "views", v)).length).sort() : []);

it("for every part of the test libraries, the rows are its folders, no more and no fewer", async () => {
  let inFolders = 0;
  for (const { name: library } of (await s.call("libraries.list", {})).libraries.filter((l) => !l.builtin)) for (const { name } of (await s.call("libraries.cells", { library })).cells) {
    const at = await s.call("libraries.cell", { library, cell: name });
    if (!at.dir) continue; // an old library file, its cells not in folders yet
    inFolders++;
    expect([...at.views].sort(), `${library}/${name}`).toEqual(has(at.dir));
    // What an agent reads of the window is the same.
    expect((await s.call("libraries.view", { library, cell: name })).views.map((r) => r.id), name).toEqual(at.views);
  }
  expect(inFolders).toBeGreaterThanOrEqual(4);
}, 60_000);

it("a built-in cell, which has no folder, has the views its files would be in", async () => {
  expect(await s.call("libraries.cell", { library: GENERIC_LIBRARY, cell: "R" })).toMatchObject({ views: ["symbol", "layout"] });
  const screw = await s.call("libraries.cell", { library: STANDARD_HARDWARE_LIBRARY, cell: "ISO4762" });
  expect([screw.views, screw.dir]).toEqual([["3d"], undefined]);
});

it("a view that comes or goes on the disk comes or goes in the window; an empty folder is none; an unknown one shows by its name and is reported", async () => {
  const views = async () => (await s.call("libraries.cell", { library: "jlc-parts", cell: "LM358DR2G" })).views;
  const { dir } = await s.call("libraries.cell", { library: "jlc-parts", cell: "LM358DR2G" });
  expect(await views()).toEqual(["symbol", "layout", "datasheet"]);
  put(`${dir}/views/models/op/entry.json`, "{}");
  put(`${dir}/views/x-ray/front.txt`, "x");
  mkdirSync(join(KB, dir!, "views/drawing"));
  expect(await views()).toEqual(["symbol", "layout", "models", "datasheet", "x-ray"]);
  expect(viewWord("x-ray")).toBe("x-ray");
  expect(viewFolderFindings(KB)).toMatchObject([{ severity: "warning", code: "unknown-view", path: `${dir}/views/x-ray` }]);
  expect((await s.call("kb.check", {})).text).toContain("unknown-view");
  rmSync(join(KB, dir!, "views/models"), { recursive: true });
  rmSync(join(KB, dir!, "views/x-ray"), { recursive: true });
  expect(await views()).toEqual(["symbol", "layout", "datasheet"]);
});

/** Lists of these words or folder names that aren't about a cell's views, each with what it is. */
const OTHER: Record<string, string> = {
  "packages/core/src/design-items.ts": "which views an open project shows when it has no folder; names none",
  "packages/kb/src/cell-paths.ts": "which folders make a cell an assembly, a board or a part",
  "apps/niulang/src/workspace-panel.tsx": "which views can be added to a cell",
};

it("nobody else keeps a list of the views: it is packages/kb/src/view-kinds.ts, for every window", () => {
  const sources = (d: string): string[] => readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.name === "node_modules" || e.name === "dist" ? [] : e.isDirectory() ? sources(join(d, e.name)) : /\.tsx?$/.test(e.name) && !/\.(test|d)\.tsx?$/.test(e.name) ? [join(d, e.name)] : []));
  const words = new Set([...VIEW_NAMES.map(viewWord), "Footprint", "Model", "3D model"]), folders = new Set<string>(VIEW_NAMES);
  const found = ["packages", "apps"].flatMap((top) => readdirSync(join(REPO, top)).flatMap((n) => [join(REPO, top, n, "src"), join(REPO, top, n, "web/src")])).filter((d) => existsSync(d)).flatMap(sources).flatMap((f) => {
    const text = readFileSync(f, "utf8");
    // Three of the words, or five of the folder names, in one array or object (one level of brackets inside it).
    return [...text.matchAll(/[[{][^[\]{}]*(?:[[{][^[\]{}]*[\]}][^[\]{}]*)*[\]}]/g)].flatMap((m) => {
      const said = new Set([...m[0].matchAll(/"([^"\n]{1,16})"/g)].map((x) => x[1]!)), count = (of: Set<string>) => [...said].filter((w) => of.has(w)).length;
      return count(words) >= 3 || count(folders) >= 5 ? [`${relative(REPO, f).replaceAll("\\", "/")}`] : [];
    });
  });
  expect([...new Set(found)].filter((f) => !OTHER[f])).toEqual(["packages/kb/src/view-kinds.ts"]);
});
