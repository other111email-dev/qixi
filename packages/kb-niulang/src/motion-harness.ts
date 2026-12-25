/** A throwaway knowledge base with an arm on a base, for the motion tests (Niulang 0258). Tests only. */
import type { MotionView } from "@niulang/core";
import { box, outline, strengthKb } from "./strength-harness.ts";
import { stopMotion } from "./motion.ts";

const on = (z: number) => ({ origin: [0, 0, z] as [number, number, number], normal: [0, 0, 1] as [number, number, number], xDir: [1, 0, 0] as [number, number, number] });
export const ARM = { long: 100, wide: 20, thick: 5 };

/**
 * The base is a 40 × 40 × 5 plate with a hole at 20, 20; the arm lies on it, turning about its own hole at one end (10,
 * 10), and reaches out along x. "Down" is −y in the tests that let it swing, so gravity turns it about z.
 */
export async function motionKb() {
  const k = await strengthKb("niulang,niulang-motion");
  const by = {};
  const pad = async (item: string, title: string, sketch: ReturnType<typeof outline>, length: number, more = {}) =>
    k.b.call("niulang.feature.add", { item, itemTitle: title, feature: { feature: "pad", title, sketch, length }, ...more, ...by } as never);
  await pad("base", "Base", outline("Plate", box(40, 40), [{ c: [20, 20], r: 2 }]), 5);
  await pad("arm", "Arm", outline("Arm", box(ARM.long, ARM.wide), [{ c: [10, 10], r: 2 }]), ARM.thick);
  await k.b.call("niulang.assembly.create", { title: "Swing", id: "swing", parts: [{ item: "base" }, { item: "arm" }] } as never);
  const asm = await k.b.call("niulang.assembly.get", { item: "swing" });
  const [base, arm] = asm.instances.map((i) => i.id) as [string, string];
  const add = (mate: object) => k.b.call("niulang.mate.add", { assembly: "swing", mate } as never);
  await add({ mate: "ground", title: "Base stays", a: { instance: base, ref: "Base start face" } });
  await add({ mate: "concentric", title: "Pin", a: { instance: arm, ref: "Arm side h0" }, b: { instance: base, ref: "Base side h0" } });
  await add({ mate: "coincident", title: "Arm on base", a: { instance: arm, ref: "Arm start face" }, b: { instance: base, ref: "Base end face" } });
  const run = async (item = "swing"): Promise<MotionView> => {
    let v = await k.b.call("niulang.motion.run", { item });
    while (v.job && (v.job.state === "running" || v.job.state === "stopping")) {
      await new Promise((ok) => setTimeout(ok, 100));
      v = await k.b.call("niulang.motion.get", { item });
    }
    if (v.job) throw new Error(v.job.error ?? v.job.state);
    return v;
  };
  return { ...k, base, arm, add, moving: run, on, close: async () => { await stopMotion(); await k.close(); } };
}
