/**
 * The dev stub of Niulang's command API over the app's fixture (Niulang D0008): what the app is built
 * against until S1's server is merged. Checks the demo's answers come out of the command API.
 */
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { stubHandlers } from "../dev/stub.ts";

const kb = join(import.meta.dirname, "fixture-kb");

describe("stub command API over the fixture", () => {
  it("lists items and shows an assembly with its instances", async () => {
    const h = stubHandlers(kb);
    const items = await h["items.list"]({});
    expect(items.map((i) => i.id).sort()).toEqual(["asm-bad", "asm-good", "ecc83", "enclosure-bad", "enclosure-good"]);
    const a = await h["assembly.get"]({ item: "asm-bad" });
    expect(a.instances.map((i) => i.alias)).toEqual(["Board", "Enclosure"]);
    expect(a.instances[1]!.view.bodies.map((b) => b.step)).toEqual(["products/enclosure-bad/views/3d/imported/base.step", "products/enclosure-bad/views/3d/imported/lid.step"]) // brought in: source (e18);
  });

  it("bad assembly: two failures (standoff 2 off, lid too low)", async () => {
    const r = await stubHandlers(kb)["fit.check"]({ assembly: "asm-bad" });
    expect(r.ok).toBe(false);
    const fails = r.findings.filter((f) => f.level === "fail");
    expect(fails.map((f) => f.check).sort()).toEqual(["clearance", "mounting"]);
    expect(fails.find((f) => f.check === "mounting")!.text).toContain("P6 misses Standoff 2: 0.6 mm off");
  });

  it("good assembly fits; P8's interface is proposed and kept", async () => {
    const h = stubHandlers(kb);
    let r = await h["fit.check"]({ assembly: "asm-good" });
    expect(r.ok).toBe(true);
    expect(r.findings.some((f) => f.check === "interface-missing")).toBe(true);
    const props = await h["interface.propose"]({ assembly: "asm-good" });
    expect(props.map((p) => p.title)).toEqual(["P8 on Standoff 4"]);
    const p = props[0]!;
    await h["interface.add"]({ assembly: "asm-good", interface: { interface: p.interface, title: p.title, sides: p.sides, tolerance: p.tolerance }, by: "test" });
    r = await h["fit.check"]({ assembly: "asm-good" });
    expect(r.findings.some((f) => f.check === "interface-missing")).toBe(false);
  });

  it("answers what's on the other side of P5", async () => {
    const a = await stubHandlers(kb).across({ assembly: "asm-good", subject: "P5" });
    expect(a.text).toBe("P5 sits on Standoff 1 of ECC83 enclosure (0 mm off, tolerance 0.2 mm).");
  });

  it("names a ref from picked faces and renames it", async () => {
    const h = stubHandlers(kb);
    const ref = await h["ref.name"]({ body: "enclosure-good-lid", name: "Lid top", role: "datum", faces: [1], by: "test" });
    expect(ref.geometry.type).toBe("plane");
    const again = await h["ref.rename"]({ ref: ref.id, name: "Lid outer face", by: "test" });
    expect(again.aliases).toContain("Lid top");
    expect((await h["item.get"]({ item: "enclosure-good" })).bodies[1]!.refs.map((r) => r.name)).toContain("Lid outer face");
  }, 60_000);
});
