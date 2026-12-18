import { describe, expect, it } from "vitest";
import { cellName } from "./cell-name.ts";

describe("cellName (batch 27 e24)", () => {
  it("shows a KiCad demo's name, its title on hover", () => {
    expect(cellName({ id: "demo/vme-wren", label: "KiCad demo: vme-wren" })).toEqual({ name: "vme-wren", title: "KiCad demo: vme-wren" });
    expect(cellName({ id: "fixture/basic", label: "Test design: basic" })).toEqual({ name: "basic", title: "Test design: basic" });
  });
  it("keeps a plain name as it is, with no title", () => {
    expect(cellName({ id: "projects/ecc83-pp/ecc83-pp", label: "ecc83-pp" })).toEqual({ name: "ecc83-pp" });
    expect(cellName({ id: "piston-rod", title: "Piston rod" })).toEqual({ name: "Piston rod" });
  });
  it("falls back to the id's last part", () => {
    expect(cellName({ id: "projects/a/b" })).toEqual({ name: "b" });
  });
});
