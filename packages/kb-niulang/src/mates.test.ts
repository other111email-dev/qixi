/**
 * Mates through the command API on the ecc83 demo (Niulang D0039–D0042, batch 12 item 11 "Done"): the board
 * moved away from its enclosure, then mated back from scratch by three arrows (P5 → Standoff 2 and P7 →
 * Standoff 4 concentric, the board's bottom → Standoff 1's top coincident), each arrow given as two points
 * that the code hit-tests to named ends; then the fit check passes on the mated positions.
 */
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { add, type AssemblyView, applyPoint, type Transform, type Vec3 } from "@niulang/core";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildFixture, ECC83_PCB } from "./fixture.ts";
import { endArg, main } from "./cli.ts";
import { type Handlers, makeHandlers } from "./handlers.ts";
import { MATE_TOOLS } from "./mate-tools.ts";
import { readNodeMap as readNodes, writeNodeMap } from "./view-store.ts";
// A view file's nodes, loosely typed for the assertions (as JSON.parse gave them before e18).
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const readNodeMap = (root: string, rel: string) => readNodes(root, rel) as Record<string, any>;
process.env.ZHINU_AGENT_EDITS = "propose"; // written for Manual mode (D0041); Auto, the default since D0380, has its own tests

const ASM = "ecc83-in-enclosure";
const asmRel = `projects/ecc83-pp/${ASM}/views/assembly/assembly.jsonl`;
const asmNode = (kb: string) => Object.values(readNodeMap(kb, asmRel)).find((n) => n.kind === "assembly") as any;

/** A point on the top of a board hole, just inside its circle; a point on a standoff's top face. */
function holeTop(v: AssemblyView, hole: string): Vec3 {
  const b = v.instances.find((i) => i.id === "board")!;
  const h = b.view.board!.holes.find((x) => x.ref === hole)!;
  return applyPoint(b.transform, [h.at[0] + h.diameter / 4, -h.at[1], b.view.board!.thickness]);
}
function standoffTop(v: AssemblyView, name: string): Vec3 {
  const e = v.instances.find((i) => i.id === "enclosure")!;
  const r = e.view.bodies.flatMap((x) => x.refs).find((x) => x.name === name)!;
  if (r.geometry.type !== "axis") throw new Error("not an axis");
  return applyPoint(e.transform, add(r.geometry.origin, [1, 0.5, 0]));
}

describe.skipIf(!existsSync(ECC83_PCB))("mates on the ecc83 demo (draw to mate)", () => {
  let dir: string, kb: string, h: Handlers, placed: Transform;
  beforeAll(async () => {
    process.env.NIULANG_FEATURES = "zhinu-link";
    dir = mkdtempSync(join(tmpdir(), "niulang-mates-"));
    kb = join(dir, "kb");
    await buildFixture(kb, { kicadCli: false });
    h = makeHandlers(kb);
    // Move the board off its standoffs: 8 mm across, 6 back, 22 up, turned 10° (a board dropped in anywhere).
    const map = readNodeMap(kb, asmRel);
    const a = Object.values(map).find((n) => n.kind === "assembly") as any;
    const board = a.instances.find((i: { id: string }) => i.id === "board");
    placed = structuredClone(board.transform);
    const s = Math.sin((10 * Math.PI) / 360);
    board.transform = { translate: add(placed.translate, [8, -6, 22]), rotate: [0, 0, s, Math.cos((10 * Math.PI) / 360)] };
    writeNodeMap(kb, asmRel, map);
  }, 60_000);
  afterAll(() => rmSync(dir, { recursive: true, force: true }));

  it("starts unplaced: no mates, and the fit check fails", async () => {
    const m = await h["mates.get"]({ assembly: ASM });
    expect(m.mates).toEqual([]);
    expect(m.solve.status).toBe("empty");
    expect((await h["fit.check"]({ assembly: ASM })).ok).toBe(false);
  });

  it("mates the board in from scratch by three arrows, and then it fits", async () => {
    let v = await h["assembly.get"]({ item: ASM });
    // Arrow 1: P5 → Standoff 2 (its interface's pair). The tip is on the standoff's top face; the code pairs the hole's axis with the standoff's axis.
    const p1 = await h["mate.propose"]({ assembly: ASM, from: { at: holeTop(v, "P5"), instance: "board" }, to: { at: standoffTop(v, "Standoff 2"), instance: "enclosure" } });
    expect(p1.hits?.from?.candidates[0]!.end.ref).toBe("hole:P5");
    expect(p1.hits?.to?.candidates.map((c) => c.name)).toEqual(["Standoff 2 · top", "Standoff 2"]);
    expect(p1.mate).toMatchObject({ mate: "concentric", a: { instance: "board", ref: "hole:P5" }, b: { instance: "enclosure", ref: "ref:ref-ecc83-enclosure-standoff-2" }, flip: false, interface: "if-ecc83-in-enclosure-p5" });
    expect(p1.solve.status).toBe("under");
    const k1 = await h["mate.add"]({ assembly: ASM, mate: p1.mate, by: "Ben" });
    expect(k1.mate.state).toBe("kept");
    expect(k1.solve.free[0]!.movements.sort()).toEqual(["slide along z", "turn about P5's axis"]);

    // Arrow 2: P7 → Standoff 4, the opposite corner.
    v = await h["assembly.get"]({ item: ASM });
    const p2 = await h["mate.propose"]({ assembly: ASM, from: { at: holeTop(v, "P7"), instance: "board" }, to: { at: standoffTop(v, "Standoff 4"), instance: "enclosure" } });
    expect(p2.mate.mate).toBe("concentric");
    const k2 = await h["mate.add"]({ assembly: ASM, mate: p2.mate, by: "Ben" });
    expect(k2.solve.free[0]!.movements).toEqual(["slide along z"]);
    // What's left is proposed in code, with its reason.
    const sug = await h["mate.suggest"]({ assembly: ASM });
    expect(sug.suggestions[0]!.mate.title).toBe("ECC83 board bottom ⟷ Standoff 2 · top");
    expect(sug.suggestions[0]!.reason).toMatch(/fixes the height/);

    // Arrow 3: from the board (its middle, away from the holes; drawn from above, so on its top face) → Standoff 1's
    // top. The code takes the board's face towards the standoff: its bottom. There's a gap, so it asks.
    v = await h["assembly.get"]({ item: ASM });
    const b = v.instances.find((i) => i.id === "board")!;
    const bottom = applyPoint(b.transform, [140, -110, b.view.board!.thickness]);
    const p3 = await h["mate.propose"]({ assembly: ASM, from: { at: bottom, instance: "board" }, to: { at: standoffTop(v, "Standoff 1"), instance: "enclosure" } });
    expect(p3.mate).toMatchObject({ mate: "coincident", a: { ref: "face:bottom" }, b: { ref: "ref:ref-ecc83-enclosure-standoff-1#end" }, flip: false });
    expect(p3.question).toMatch(/^Flush, or keep the \d+\.\d\d mm gap\?$/);
    expect(p3.solve.status).toBe("placed");
    expect(p3.fit?.ok).toBe(true);
    const k3 = await h["mate.add"]({ assembly: ASM, mate: p3.mate, by: "Ben" });
    expect(k3.solve.status).toBe("placed");
    expect(k3.text).toMatch(/Fully placed: ECC83 board on ECC83 enclosure, 0 free movements/);

    // Stored: the board is back where the fixture had it (to the holes' 0.05 mm misfit), and it fits.
    const a = asmNode(kb);
    const t = a.instances.find((i: { id: string }) => i.id === "board").transform as Transform;
    for (let k = 0; k < 3; k++) expect(Math.abs(t.translate[k]! - placed.translate[k]!)).toBeLessThan(0.1);
    expect(Math.abs(t.rotate[3])).toBeGreaterThan(Math.cos((0.2 * Math.PI) / 360));
    const fit = await h["fit.check"]({ assembly: ASM });
    expect(fit.ok).toBe(true);
    expect(fit.findings.filter((f) => f.check === "mounting").map((f) => f.level)).toEqual(["ok", "ok", "ok", "ok"]);
    const mates = readNodeMap(kb, `projects/ecc83-pp/${ASM}/views/assembly/assembly.jsonl`);
    expect(Object.values(mates).filter((m) => m.kind === "mate").map((m) => (m as { provenance: { by: string } }).provenance.by)).toEqual(["Ben", "Ben", "Ben"]);
  });

  it("an agent's mate is a proposal: it moves nothing until a person keeps it", async () => {
    const before = (await h["mates.get"]({ assembly: ASM })).mates;
    const third = before.find((m) => m.mate === "coincident")!;
    const r = await h["mate.remove"]({ assembly: ASM, mate: third.id, by: "Ben" });
    expect(r.solve.status).toBe("under");
    const sug = await h["mate.suggest"]({ assembly: ASM });
    const agent = makeHandlers(kb, { writerKind: "agent" });
    const pa = await agent["mate.add"]({ assembly: ASM, mate: { ...sug.suggestions[0]!.mate, reason: sug.suggestions[0]!.reason }, by: "claude-opus-5-5" });
    expect(pa.mate.state).toBe("proposed");
    expect(pa.text).toMatch(/1 proposed, waiting for a person/);
    expect(pa.solve.status).toBe("under");
    await expect(agent["mate.decide"]({ assembly: ASM, mate: pa.mate.id, keep: true, by: "claude-opus-5-5" })).rejects.toThrow(/Only a person keeps/);
    const kept = await h["mate.decide"]({ assembly: ASM, mate: pa.mate.id, keep: true, by: "Ben" });
    expect(kept.solve.status).toBe("placed");
    expect(kept.mates.find((m) => m.id === pa.mate.id)!.state).toBe("kept");
  });

  it("flip and over-constrained, in words", async () => {
    const m = (await h["mates.get"]({ assembly: ASM })).mates.find((x) => x.mate === "coincident")!;
    const flipped = await h["mate.edit"]({ assembly: ASM, mate: m.id, flip: true, by: "Ben" });
    // Faces the same way can't hold with the two concentric axes the same way round: it says so and moves nothing.
    expect(flipped.solve.status).toBe("over");
    expect(flipped.solve.text).toMatch(/Over-constrained: .* misses by/);
    const back = await h["mate.edit"]({ assembly: ASM, mate: m.id, flip: false, by: "Ben" });
    expect(back.solve.status).toBe("placed");
  });

  it("the agent tools and the CLI say the same, in words", async () => {
    const agent = makeHandlers(kb, { writerKind: "agent" });
    const call = ((m: string, p: unknown) => (agent as Record<string, (x: unknown) => Promise<unknown>>)[m]!({ ...(p as object), by: "claude-opus-5-5" })) as never;
    const tool = (n: string) => MATE_TOOLS.find((t) => t.name === n)!;
    expect(await tool("niulang_mates").run({ assembly: ASM }, call)).toMatch(/Fully placed/);
    const hit = await tool("niulang_mate_hit").run({ assembly: ASM, at: standoffTop(await h["assembly.get"]({ item: ASM }), "Standoff 3"), instance: "enclosure" }, call);
    expect(hit).toMatch(/Standoff 3 · top/);
    const prop = await tool("niulang_mate_propose").run({ assembly: ASM, from: { instance: "board", ref: "hole:P6" }, to: { instance: "enclosure", ref: "Standoff 3" } }, call);
    expect(prop).toMatch(/P6 ⟷ Standoff 3: concentric/);
    expect(await tool("niulang_mate_suggest").run({ assembly: ASM }, call)).toMatch(/P6 is 0\.\d\d mm off Standoff 3: lines up, no mate needed/);
    // A person's kept mate isn't the agent's to change.
    const kept = (await h["mates.get"]({ assembly: ASM })).mates[0]!;
    await expect(tool("niulang_mate_remove").run({ assembly: ASM, mate: kept.id }, call)).rejects.toThrow(/ask them to remove it/);
    expect(endArg("board/hole:P5")).toEqual({ instance: "board", ref: "hole:P5" });
    expect(endArg("1,2.5,-3@enclosure")).toEqual({ at: [1, 2.5, -3], instance: "enclosure" });
    expect(await main(["mates", kb, ASM])).toBe(0);
  });
});
