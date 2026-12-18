// Niulang's boy and ox (Niulang D0021): the mockup's variant A and the plain ox, drawable on the shared code.
import { describe, expect, it } from "vitest";
import type { Px, Sprite } from "../sprites.ts";
import { compose } from "../sprites.ts";
import { BOY, BOY_ARMS, BOY_FACE, BOY_FEET, NIULANG_CHARACTER, OX, OX_REST, OX_STEP } from "./niulang.ts";
import { ZHINU_CHARACTER } from "./zhinu.ts";

const sane = (s: Sprite, w: number, h: number) => {
  expect(s.rows).toHaveLength(h);
  for (const r of s.rows) {
    expect(r).toHaveLength(w);
    for (const ch of r) if (ch !== ".") expect(s.palette[ch], `letter ${ch}`).toBeDefined();
  }
};
const inside = (s: Sprite, px: Px[]) => {
  for (const [x, y, ch] of px) {
    expect(x >= 0 && x < s.rows[0]!.length && y >= 0 && y < s.rows.length, `${x},${y}`).toBe(true);
    if (ch !== ".") expect(s.palette[ch], `letter ${ch}`).toBeDefined();
  }
};

describe("Niulang's character", () => {
  it("the boy is 24×24 with the straw hat (variant A), and every pose stays on his sprite", () => {
    sane(BOY, 24, 24);
    expect(BOY.rows[4]).toBe("..tttttttttttttttttttt..");
    for (const set of [BOY_ARMS, BOY_FACE, BOY_FEET]) for (const px of Object.values(set)) inside(BOY, px);
  });
  it("the ox is 30×16, plain (no blanket colours), with its bell and rope collar", () => {
    sane(OX, 30, 16);
    sane(OX_REST, 30, 16);
    inside(OX, OX_STEP);
    expect(Object.keys(OX.palette)).not.toContain("g");
    expect(OX.rows.join("")).toContain("o");
    expect(OX.rows.join("")).toContain("r");
  });
  it("composes with an outline", () => {
    const g = compose(OX, OX_STEP, "#1f1915");
    expect(g.flat().filter(Boolean).length).toBeGreaterThan(OX.rows.join("").replace(/\./g, "").length);
  });
  it("has his own name and lines and the ox as helper; Zhinü has no helper", () => {
    expect(NIULANG_CHARACTER.name).toBe("Niulang");
    expect(NIULANG_CHARACTER.helper?.w).toBe(30);
    expect(NIULANG_CHARACTER.label("idle")).toContain("him");
    expect(ZHINU_CHARACTER.helper).toBeUndefined();
    expect(ZHINU_CHARACTER.label("idle")).toBe("Zhinü, your companion (idle): click her");
  });
});
