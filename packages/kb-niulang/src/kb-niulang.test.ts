import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { decodeView3d } from "@zhinu/kb";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { featuresOn, writeStep } from "@niulang/core";
import { formatSearch } from "@zhinu/kb-host";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildFixture, ECC83_PCB } from "./fixture.ts";
import { makeHandlers } from "./handlers.ts";
import { openNiulangKb } from "./kb.ts";
import { startServer } from "./server.ts";
import { readStep } from "./step.ts";

const hasBoard = existsSync(ECC83_PCB);

describe("STEP in Node (occt-import-js)", () => {
  it("reads the fixture writer's solids back as exact planes and cylinders", async () => {
    const r = await readStep(new TextEncoder().encode(writeStep("t", [{ type: "box", min: [0, 0, -2], max: [10, 20, 0] }, { type: "cylinder", base: [5, 5, 0], radius: 3, height: 6 }])));
    expect(r.faces.map((f) => f.surface)).toEqual(["plane", "plane", "plane", "plane", "plane", "plane", "plane", "plane", "cylinder"]);
    const cyl = r.faces[8]!;
    expect(cyl.radius).toBeCloseTo(3, 6);
    expect(cyl.axisPoint![0]).toBeCloseTo(5, 6);
    // Outward normals on the box (the bottom face points down).
    expect(r.faces[0]!.normal![2]).toBeCloseTo(-1, 9);
  });
});

describe.skipIf(!hasBoard)("the Phase 0 demo knowledge base (KiCad's ecc83 demo board)", () => {
  let dir: string;
  let kb: string;
  beforeAll(async () => {
    process.env.NIULANG_FEATURES = "zhinu-link";
    dir = mkdtempSync(join(tmpdir(), "niulang-kb-"));
    kb = join(dir, "kb");
    await buildFixture(kb, { kicadCli: false });
  }, 60_000);
  afterAll(() => rmSync(dir, { recursive: true, force: true }));

  it("lists items by cell.json and shows the board's holes and heights", async () => {
    const h = makeHandlers(kb);
    expect((await h["items.list"]({})).map((i) => i.id)).toEqual(["ecc83-enclosure", "ecc83-enclosure-bad", "ecc83-in-bad-enclosure", "ecc83-in-enclosure", "ecc83-pp"]);
    const board = (await h["item.get"]({ item: "ecc83-pp" })).board!;
    expect(board.holes.map((x) => x.ref).sort()).toEqual(["P5", "P6", "P7", "P8"]);
    expect(board.holes.every((x) => x.diameter === 3.2)).toBe(true);
    expect(board.outline).toHaveLength(1);
    expect(board.heights.find((x) => x.ref === "U1")).toMatchObject({ height: 56, source: "claim" });
    expect(board.heights.find((x) => x.ref === "C1")!.source).toBe("fitted");
  });

  it("the good assembly fits; the bad one has exactly the two failures", async () => {
    const h = makeHandlers(kb);
    const good = await h["fit.check"]({ assembly: "ecc83-in-enclosure" });
    expect(good.ok).toBe(true);
    expect(good.findings.filter((f) => f.level !== "ok" && f.check !== "unseen")).toEqual([]);
    // Parts with no 3D model or height aren't guessed any more (batch 19 item 4): named in one warning.
    expect(good.findings.find((f) => f.check === "unseen")?.text).toMatch(/parts? ha(s|ve) no 3D model or height on .*, so (it's|they're) left out of the clearance check/);
    const bad = await h["fit.check"]({ assembly: "ecc83-in-bad-enclosure" });
    const fails = bad.findings.filter((f) => f.level === "fail");
    expect(fails.map((f) => f.text)).toEqual([
      "P6 on Standoff 3 of ECC83 enclosure (bad): 0.60 mm off the standoff's axis, tolerance 0.20 mm (0.40 mm too far).",
      "U1 (56.0 mm tall, from a height-mm claim) goes 3.60 mm into Lid inner face of ECC83 enclosure (bad): it needs 3.60 mm more room.",
    ]);
    expect(bad.findings.filter((f) => f.level === "warn" && f.check !== "unseen")).toEqual([]);
  });

  it("says what's on the other side of P5", async () => {
    const r = await makeHandlers(kb).across({ assembly: "ecc83-in-enclosure", subject: "P5" });
    expect(r.text).toBe("P5 sits on Standoff 2 of ECC83 enclosure (0.05 mm off, tolerance 0.20 mm).");
    expect(r.matches[0]!.other).toEqual({ side: "mechanical", item: "ecc83-enclosure", namedRef: "ref-ecc83-enclosure-standoff-2" });
  });

  it("lists an assembly's children and says what uses each ref (Niulang D0077, D0079)", async () => {
    const h = makeHandlers(kb);
    const rows = await h["items.list"]({});
    expect(rows.find((r) => r.id === "ecc83-in-enclosure")!.children).toEqual(["ecc83-pp", "ecc83-enclosure"]);
    expect(rows.find((r) => r.id === "ecc83-enclosure")!.children).toBeUndefined();
    // Where each lives (Niulang D0106), for Zhinü's This project: its folder; the board also its KiCad board's folder.
    expect(rows.find((r) => r.id === "ecc83-enclosure")!.folders).toEqual([join(kb, "projects/ecc83-pp/ecc83-enclosure")]);
    expect(rows.find((r) => r.id === "ecc83-pp")!.folders).toEqual([join(kb, "projects/ecc83-pp/ecc83-pp"), dirname(ECC83_PCB)]);
    // Its views (batch 34 w1, Qixi Q0029; session API 42): the Workspace tree's rows; the enclosure's 3D at least.
    expect(rows.find((r) => r.id === "ecc83-enclosure")!.views).toContain("3d");
    expect(rows.every((r) => Array.isArray(r.views))).toBe(true);
    const v = await h["item.get"]({ item: "ecc83-enclosure" });
    const users = Object.assign({}, ...v.bodies.map((b) => b.refUsers ?? {})) as Record<string, { id: string; kind: string }[]>;
    // Standoff 2 carries P5: the interface uses it. Nothing points at a ref from the ref itself or its body.
    expect(users["ref-ecc83-enclosure-standoff-2"]?.map((u) => u.kind)).toContain("interface");
    expect(Object.values(users).flat().some((u) => u.kind === "named-ref" || u.kind === "mechanical-body")).toBe(false);
  });

  it("is a clean knowledge base, and search finds refs and footprints by name", async () => {
    const { kb: opened } = await openNiulangKb(kb, { save: false });
    expect(opened.index.findings.filter((f) => f.severity !== "info")).toEqual([]);
    expect(formatSearch(opened.index, "Standoff 2")).toContain("subject ref:ref-ecc83-enclosure-standoff-2 (Standoff 2)");
    expect(opened.index.subjects["footprint:ecc83-pp/P5"]?.aliases).toContain("P5");
    // Interfaces are about both sides.
    const about = opened.index.nodes["if-ecc83-in-enclosure-p5"]!.about.map((a) => a.subject ?? a.ref);
    expect(about).toEqual(expect.arrayContaining(["footprint:ecc83-pp/P5", "ref-ecc83-enclosure-standoff-2", "cell:ecc83-pp"]));
  });

  it("names a ref from picked faces, finds it again after the STEP changes, and marks it lost when it's gone", async () => {
    const h = makeHandlers(kb);
    const stepPath = join(kb, "projects/ecc83-pp/ecc83-enclosure/views/3d/imported/base.step"); // brought in: source (e18)
    const { faces } = await readStep(stepPath);
    const floorTop = faces.findIndex((f) => f.surface === "plane" && f.normal![2] > 0.999 && Math.abs(f.centroid[2]) < 1e-6 && f.area > 1000);
    const r = await h["ref.name"]({ body: "body-ecc83-enclosure-base", name: "Floor", role: "datum", faces: [floorTop], by: "Ben" });
    expect(r.geometry).toMatchObject({ type: "plane", normal: [0, 0, 1] });
    expect(r.provenance.by).toBe("Ben");
    const stored = decodeView3d("3d.jsonl", readFileSync(join(kb, "projects/ecc83-pp/ecc83-enclosure/views/3d/3d.jsonl"), "utf8")).nodes[r.id]! as Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
    expect(stored.faces[0].surface).toBe("plane");
    expect(JSON.stringify(stored)).not.toMatch(/"face(Index)?"\s*:/); // no face numbers stored (D0003)

    const renamed = await h["ref.rename"]({ ref: r.id, name: "Floor top", by: "Ben" });
    expect(renamed.aliases).toContain("Floor");

    // Move standoff 2 by 0.5 mm, drop standoff 4: Standoff 2 is found again (moved), Standoff 4 is lost.
    const text = readFileSync(stepPath, "utf8");
    const base = text.match(/CARTESIAN_POINT\('',\(5\.86,44\.545,0\.\)\)/g);
    expect(base?.length).toBeGreaterThan(0);
    const changed = await rewriteStandoffs(stepPath);
    expect(changed).toBe(true);
    const view = await h["item.get"]({ item: "ecc83-enclosure" });
    const refs = view.bodies.find((b) => b.body.id === "body-ecc83-enclosure-base")!.refs;
    const s2 = refs.find((x) => x.name === "Standoff 2")!;
    expect(s2.lost).toBeFalsy();
    expect(s2.geometry).toMatchObject({ type: "axis" });
    if (s2.geometry.type === "axis") expect(s2.geometry.origin[0]).toBeCloseTo(6.36, 4);
    expect(refs.find((x) => x.name === "Standoff 4")!.lost).toBe(true);
    expect(refs.find((x) => x.name === "Floor top")!.lost).toBeFalsy();

    const fit = await h["fit.check"]({ assembly: "ecc83-in-enclosure" });
    expect(fit.findings.filter((f) => f.level === "fail").map((f) => f.check).sort()).toEqual(["mounting", "mounting", "ref-lost"]);
  });

  it("proposes interfaces for holes without one and keeps them through writeNode", async () => {
    const h = makeHandlers(kb);
    // The cell's knowledge.jsonl (Qixi Q0012): P7's interface line dropped.
    const path = join(kb, "projects/ecc83-pp/ecc83-in-bad-enclosure/knowledge/knowledge.jsonl");
    writeFileSync(path, readFileSync(path, "utf8").split("\n").filter((l) => !l.includes('"id":"if-ecc83-in-bad-enclosure-p7"')).join("\n"));
    const missing = await h["fit.check"]({ assembly: "ecc83-in-bad-enclosure" });
    expect(missing.findings.filter((f) => f.check === "interface-missing").map((f) => f.subjects[0])).toEqual(["footprint:ecc83-pp/P7"]);
    const props = await h["interface.propose"]({ assembly: "ecc83-in-bad-enclosure" });
    expect(props.map((p) => p.title)).toEqual(["P7 on Standoff 4"]);
    const { kind: _k, about: _a, provenance: _p, ...p } = props[0]!;
    const kept = await h["interface.add"]({ assembly: "ecc83-in-bad-enclosure", interface: p, by: "claude-opus-5-5" });
    expect(kept.id).toBe("if-ecc83-in-bad-enclosure-p7");
    expect(kept.provenance).toMatchObject({ by: "claude-opus-5-5", origin: "ai" });
    const after = await h["fit.check"]({ assembly: "ecc83-in-bad-enclosure" });
    expect(after.findings.filter((f) => f.check === "interface-missing")).toEqual([]);
  });

  it("serves /rpc and /kb-file, and nothing outside the knowledge base", async () => {
    const s = await startServer({ root: kb, port: 0 });
    try {
      const url = `http://127.0.0.1:${(s.address() as AddressInfo).port}`;
      const rpc = await (await fetch(`${url}/rpc`, { method: "POST", body: JSON.stringify({ method: "across", params: { assembly: "ecc83-in-enclosure", subject: "P5" } }) })).json() as { result: { text: string } };
      expect(rpc.result.text).toContain("Standoff 2");
      const bad = await fetch(`${url}/rpc`, { method: "POST", body: JSON.stringify({ method: "item.get", params: { item: "nope" } }) });
      expect(bad.status).toBe(404);
      expect(((await bad.json()) as { error: { message: string } }).error.message).toContain('no item "nope"');
      const step = await fetch(`${url}/kb-file/projects/ecc83-pp/ecc83-enclosure/views/3d/imported/lid.step`);
      expect(step.status).toBe(200);
      expect((await step.text()).startsWith("ISO-10303-21;")).toBe(true);
      expect((await fetch(`${url}/kb-file/..%2F..%2Fetc%2Fpasswd`)).status).toBe(404);
      expect((await fetch(`${url}/kb-file/_kb/index/index.json`)).status).toBe(404);
    } finally {
      await new Promise((ok) => s.close(ok));
    }
  });

  it("leaves out the zhinu-link add-on's commands when it's off", async () => {
    const h = makeHandlers(kb, { features: featuresOn("core") });
    await expect(h["fit.check"]({ assembly: "ecc83-in-enclosure" })).rejects.toThrow(/zhinu-link add-on/);
    expect((await h["items.list"]({})).length).toBe(5);
  });
});

/** Move standoff 2's cylinder by +0.5 mm in x and remove standoff 4's solid, in the STEP text. */
async function rewriteStandoffs(path: string): Promise<boolean> {
  let t = readFileSync(path, "utf8");
  const before = t;
  // Standoff 2 stands at x 5.86 (its circle centres and seam points at x 5.86 and 8.86).
  t = t.replace(/\(5\.86,44\.545,/g, "(6.36,44.545,").replace(/\(8\.86,44\.545,/g, "(9.36,44.545,");
  // Standoff 4's solid: drop it from the shape representation's items.
  const solid = /#(\d+)=MANIFOLD_SOLID_BREP\('standoff 4'/.exec(t)?.[1];
  if (!solid) return false;
  t = t.replace(new RegExp(`,#${solid}(?=[,)])`), "");
  writeFileSync(path, t);
  return t !== before;
}
