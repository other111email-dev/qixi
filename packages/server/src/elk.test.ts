/** elkjs still lays out after pdfjs-dist read a PDF and left a global `self` behind (elk.ts). */
import { readFileSync } from "node:fs";
import { expect, test } from "vitest";
import { newElk } from "./elk.ts";

test("ELK works after a PDF was read", async () => {
  const pdfjs = await import("pdfjs-dist/legacy/build/pdf.mjs");
  const doc = await pdfjs.getDocument({ data: new Uint8Array(readFileSync(new URL("../../../fixtures/datasheets/ZA6202.pdf", import.meta.url))), verbosity: 0 }).promise;
  expect(doc.numPages).toBeGreaterThan(0);
  expect(typeof (globalThis as { self?: unknown }).self).toBe("object");
  const g = await (await newElk()).layout({ id: "root", children: [{ id: "a", width: 10, height: 10 }, { id: "b", width: 10, height: 10 }], edges: [{ id: "e", sources: ["a"], targets: ["b"] }] });
  expect(g.children).toHaveLength(2);
});
