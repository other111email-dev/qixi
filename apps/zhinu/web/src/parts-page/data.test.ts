import { afterEach, expect, test, vi } from "vitest";
import { partsPageCss, pick } from "../../parts-page-css.ts";
import { found, kindName, type PartLine, pictureOf, readList, readPart, readShape, shapeMeshes, webLink } from "./data.ts";

afterEach(() => vi.unstubAllGlobals());
const answers = (files: Record<string, unknown>) => vi.stubGlobal("fetch", async (url: string) => (url in files ? new Response(JSON.stringify(files[url])) : new Response("", { status: 404 })));
const PARTS: PartLine[] = [
  { name: "LM358DR", kind: "ic", about: "Dual op amp", maker: "Texas Instruments", version: 2, keywords: ["amplifier"] },
  { name: "2N3904", kind: "bjt-npn", about: "General-purpose transistor", version: 1 },
];

test("reads the library's files from where it is told, each name as one piece of the address", async () => {
  answers({ "at/index.json": { schemaVersion: 1, parts: PARTS }, "at/parts/a%2Fb.json": { schemaVersion: 1, name: "a/b" } });
  expect(await readList("at/")).toEqual(PARTS);
  expect((await readPart("at/", "a/b")).name).toBe("a/b");
  expect(pictureOf("at/", "a/b")).toBe("at/shapes/a%2Fb.png");
  await expect(readShape("at/", "gone")).rejects.toThrow("couldn't be read (404)");
});

test("a library in a format this page doesn't know isn't guessed at", async () => {
  answers({ "index.json": { schemaVersion: 2, parts: [] } });
  await expect(readList("")).rejects.toThrow("newer format");
});

test("a light shape is the part's points in mm and its triangles", () => {
  const b64 = (a: Int16Array | Uint16Array) => btoa(String.fromCharCode(...new Uint8Array(a.buffer)));
  const r = shapeMeshes({ unit: 0.5, meshes: [{ colour: [1, 0, 0], points: b64(new Int16Array([0, 0, 0, 4, 0, 0, 0, -6, 0])), triangles: b64(new Uint16Array([0, 1, 2])) }] });
  expect(r.meshes[0]).toMatchObject({ color: [1, 0, 0], attributes: { position: { array: [0, 0, 0, 2, 0, 0, 0, -3, 0] } }, index: { array: [0, 1, 2] } });
});

test("the search looks at the name, the maker, what it is, its kind and its keywords; every word counts", () => {
  const names = (s: string) => found(PARTS, s).map((p) => p.name);
  expect([names(""), names("texas amp"), names("npn"), names("amplifier"), names("texas npn")]).toEqual([["LM358DR", "2N3904"], ["LM358DR"], ["2N3904"], ["LM358DR"], []]);
  expect([kindName("bjt-npn"), kindName("new-kind"), kindName(undefined)]).toEqual(["NPN transistors", "new-kind", "Other"]);
});

test("only a web address becomes a link", () => {
  expect([webLink("https://x.test/a.pdf"), webLink({ url: "http://x.test/" }), webLink("javascript:alert(1)"), webLink({ url: "data:text/html,x" }), webLink(undefined)]).toEqual(["https://x.test/a.pdf", "http://x.test/", undefined, undefined, undefined]);
});

test("the page takes only the editor's rules it shows, and none that reach the rest of the site", () => {
  expect(pick(".chip { a: b } .chip, body { c: d } @container (max-width: 1px) { .libview-row { e: f } h1 { g: h } } .chip-row { i: j }")).toBe(".chip { a: b }\n@container (max-width: 1px) { .libview-row { e: f } }");
  const css = partsPageCss();
  for (const s of [".libview {", ".splitter {", ".fp-preview {", ".chip.on {", '[data-palette="zhinu"] {']) expect(css).toContain(s);
  expect(css).not.toMatch(/(^|\n)\s*(body|html|h\d|a|:root|\*)[\s,{]/);
  expect(css.length).toBeLessThan(40_000);
});
