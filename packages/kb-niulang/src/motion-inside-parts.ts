/**
 * Builds a knob whose shaft turns inside it, and two bigger assemblies with it, through a session (batch 47 item 6). Tests only;
 * apart from the harness so that the browser spec can use it on its own server.
 *
 *  - `knob`: one cell, two solids (Case, Shaft) and an assembly of them: the shaft turns in the case.
 *  - `panel`: a plate with two knobs held on it, and an arm held on the first one's shaft.
 *  - `rig`: a base, a boom that turns on it, and a knob held on the boom: the case moves too.
 */
type V = [number, number, number];
type P = [number, number];
const on = (z: number) => ({ origin: [0, 0, z] as V, normal: [0, 0, 1] as V, xDir: [1, 0, 0] as V });
/** As strength-harness.ts's: sides a, b, c, … from the first corner, holes h0, h1, … */
const outline = (title: string, pts: P[], circles: { c: P; r: number }[] = []) => ({
  title, plane: on(0),
  elements: [
    ...pts.map((p, i) => ({ id: String.fromCharCode(97 + i), type: "line" as const, from: p, to: pts[(i + 1) % pts.length]! })),
    ...circles.map((x, i) => ({ id: `h${i}`, type: "circle" as const, center: x.c, radius: x.r })),
  ],
});
const box = (x: number, y: number): P[] => [[0, 0], [x, 0], [x, y], [0, y]];

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export async function buildInside(b: { call(m: any, p: any): Promise<any> }) {
  const pad = async (item: string, title: string, sketch: ReturnType<typeof outline>, length: number, more = {}) =>
    b.call("niulang.feature.add", { item, itemTitle: item[0]!.toUpperCase() + item.slice(1), feature: { feature: "pad", title, sketch, length }, ...more } as never);
  const call = (m: string, p: object) => b.call(`niulang.${m}` as never, p as never) as Promise<never>;
  const mate = (assembly: string, m: object) => call("mate.add", { assembly, mate: m });

  // The knob: a 10 × 10 × 6 case with a 4 mm hole up its middle, and a flat shaft (off its axis, so it has weight to swing).
  await pad("knob", "Case", outline("Case", box(10, 10), [{ c: [5, 5], r: 2 }]), 6);
  await pad("knob", "Shaft", { ...outline("Shaft", [[3, 0], [23, 0], [23, 10], [3, 10]], [{ c: [5, 5], r: 1.5 }]), plane: on(6) } as never, 4, { newBody: true });
  await call("params.set", { item: "knob", material: "aluminium" });
  const own = await b.call("niulang.item.get", { item: "knob" } as never) as { bodies: { body: { id: string; title: string }; refs: { name: string }[] }[] };
  await call("assembly.create", { title: "Knob", id: "knob", parts: ["Case", "Shaft"].map((x) => ({ body: own.bodies.find((b) => b.body.title.includes(x))!.body.id })) });
  const [c, s] = (await b.call("niulang.assembly.get", { item: "knob" })).instances.map((i: { id: string }) => i.id) as [string, string];
  await mate("knob", { mate: "ground", title: "Case stays", a: { instance: c, ref: "Case start face" } });
  await mate("knob", { mate: "concentric", title: "Shaft in its case", a: { instance: s, ref: "Shaft side h0" }, b: { instance: c, ref: "Case side h0" } });
  await mate("knob", { mate: "coincident", title: "Shaft on its case", a: { instance: s, ref: "Shaft start face" }, b: { instance: c, ref: "Case end face" } });

  await pad("plate", "Plate", outline("Plate", box(100, 60)), 3);
  await pad("arm", "Arm", outline("Arm", box(40, 10)), 2);
  await call("params.set", { item: "arm", material: "aluminium" });
  await call("assembly.create", { title: "Panel", id: "panel", parts: [{ item: "plate" }, { item: "knob", qty: 2 }, { item: "arm" }] });
  const p = (await b.call("niulang.assembly.get", { item: "panel" })).instances.map((i: { id: string }) => i.id) as [string, string, string, string];
  const [plate, one, two, arm] = p;
  await mate("panel", { mate: "ground", title: "Plate stays", a: { instance: plate, ref: "Plate start face" } });
  const hold = async (asm: string, knob: string, to: string, name: string, x: number, y: number) => {
    await mate(asm, { mate: "coincident", title: `${knob} on ${name}`, a: { instance: knob, ref: "Case start face" }, b: { instance: to, ref: `${name} end face` } });
    await mate(asm, { mate: "distance", title: `${knob} along`, a: { instance: knob, ref: "Case side d" }, b: { instance: to, ref: `${name} side d` }, offset: -x, flip: true });
    await mate(asm, { mate: "distance", title: `${knob} across`, a: { instance: knob, ref: "Case side a" }, b: { instance: to, ref: `${name} side a` }, offset: -y, flip: true });
  };
  await hold("panel", one, plate, "Plate", 10, 20);
  await hold("panel", two, plate, "Plate", 34, 20); // its shaft can reach the first one's
  // The arm sits on the first knob's shaft, square to it: one with it.
  await mate("panel", { mate: "coincident", title: "Arm on the shaft", a: { instance: arm, ref: "Arm start face" }, b: { instance: one, ref: "Shaft end face" } });
  await mate("panel", { mate: "coincident", title: "Arm's end", a: { instance: arm, ref: "Arm side d" }, b: { instance: one, ref: "Shaft side d" }, flip: true });
  await mate("panel", { mate: "coincident", title: "Arm's side", a: { instance: arm, ref: "Arm side a" }, b: { instance: one, ref: "Shaft side a" }, flip: true });

  await pad("base", "Base", outline("Base", box(40, 40), [{ c: [20, 20], r: 2 }]), 5);
  await pad("boom", "Boom", outline("Boom", box(100, 20), [{ c: [10, 10], r: 2 }]), 5);
  await call("params.set", { item: "boom", material: "aluminium" });
  await call("assembly.create", { title: "Rig", id: "rig", parts: [{ item: "base" }, { item: "boom" }, { item: "knob" }] });
  const r = (await b.call("niulang.assembly.get", { item: "rig" })).instances.map((i: { id: string }) => i.id) as [string, string, string];
  await mate("rig", { mate: "ground", title: "Base stays", a: { instance: r[0], ref: "Base start face" } });
  await mate("rig", { mate: "concentric", title: "Boom's pin", a: { instance: r[1], ref: "Boom side h0" }, b: { instance: r[0], ref: "Base side h0" } });
  await mate("rig", { mate: "coincident", title: "Boom on base", a: { instance: r[1], ref: "Boom start face" }, b: { instance: r[0], ref: "Base end face" } });
  await hold("rig", r[2], r[1], "Boom", 80, 5);
  return { call, mate, p: { plate, one, two, arm }, r: { base: r[0], boom: r[1], knob: r[2] }, inKnob: { case: c, shaft: s } };
}
