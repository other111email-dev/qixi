/** A throwaway knowledge base with a world (a ramp, a loose box, a wall, a floor) and a cart for it (Niulang 0270). Tests only. */
import type { MotionView } from "@niulang/core";
import { stopMotion } from "./motion.ts";
import { box, outline, strengthKb } from "./strength-harness.ts";

const from = "chosen for this test";
/** The cart: a plate on two driven wheels and a slippery foot in front; its front is +x. */
export async function worldKb() {
  const k = await strengthKb("niulang,niulang-motion"), call = (m: string, p: unknown) => k.b.call(`niulang.${m}` as never, p as never) as Promise<never>;
  await call("assembly.shape", { assembly: "yard", create: true, shape: { type: "ramp", size: [200, 200, 30] }, at: [600, 400, 0], friction: 0.8, from });
  await call("assembly.shape", { assembly: "yard", shape: { type: "box", size: [40, 40, 40] }, title: "Loose box", at: [300, 0, 0], grams: 50, friction: 0.3, from });
  await call("assembly.shape", { assembly: "yard", shape: { type: "wall", length: 300, height: 60, thick: 20 }, at: [700, 0, 0], turn: [0, 0, 90], friction: 0.3, from });
  await call("motion.set", { item: "yard", floor: { friction: 0.8, from } });
  const pad = (item: string, title: string, sketch: unknown, length: number, more = {}) => call("feature.add", { item, itemTitle: title, feature: { feature: "pad", title, sketch, length }, ...more });
  // The plate with a bore across it for the axle; the foot reaches down to where the wheels do.
  const side = { origin: [0, 20, 0], normal: [0, -1, 0], xDir: [1, 0, 0] };
  await pad("plate", "Plate", { ...outline("Side", [[-20, 14], [60, 14], [60, 0], [66, 0], [66, 34], [-20, 34]], [{ c: [0, 20], r: 2 }]), plane: side }, 40);
  await pad("wheel", "Wheel", outline("Disc", [], [{ c: [0, 0], r: 20 }, { c: [0, 0], r: 2 }]), 8);
  await call("params.set", { item: "plate", material: "aluminium" });
  await call("params.set", { item: "wheel", material: "aluminium" });
  await call("assembly.create", { title: "cart", id: "cart", parts: [{ item: "plate" }, { item: "wheel", qty: 2 }] });
  const asm = await k.b.call("niulang.assembly.get", { item: "cart" }), [p, l, r] = asm.instances.map((i) => i.id) as [string, string, string];
  const mate = (m: unknown) => call("mate.add", { assembly: "cart", mate: m });
  await mate({ mate: "ground", title: "Plate stays", a: { instance: p, ref: "Plate start face" } });
  // Both wheels' faces lie against the plate, so on one side the wheel is on its axle the other way round.
  for (const [w, face, name, flip] of [[l, "Plate start face", "Left", true], [r, "Plate end face", "Right", false]] as const) {
    await mate({ mate: "concentric", title: `${name} axle`, a: { instance: w, ref: "Wheel side h1" }, b: { instance: p, ref: "Plate side h0" }, flip });
    await mate({ mate: "coincident", title: `${name} on the side`, a: { instance: w, ref: "Wheel start face" }, b: { instance: p, ref: face }, flip: false });
  }
  if ((await k.b.call("niulang.mates.get", { assembly: "cart" })).solve.status === "over") throw new Error("the cart's mates don't hold");
  let v = await k.b.call("niulang.motion.set", { item: "cart", world: { assembly: "yard", at: [0, -300, 0] }, surface: { part: l, friction: 0.9, from }, seconds: 1 } as never) as MotionView;
  v = await call("motion.set", { item: "cart", surface: { part: r, friction: 0.9, from } });
  for (const j of v.joints) {
    // A joint's plus is about the plate's bore, which looks to +y: forward is plus for both.
    v = await call("motion.set", { item: "cart", motor: { joint: j.id, drive: "speed", value: 360, limit: 100, from } });
  }
  const moving = async (item: string): Promise<MotionView> => {
    let x = await k.b.call("niulang.motion.run", { item });
    while (x.job && (x.job.state === "running" || x.job.state === "stopping")) { await new Promise((ok) => setTimeout(ok, 100)); x = await k.b.call("niulang.motion.get", { item }); }
    if (x.job) throw new Error(x.job.error ?? x.job.state);
    return x;
  };
  return { ...k, moving, close: async () => { await stopMotion(); await k.close(); } };
}
