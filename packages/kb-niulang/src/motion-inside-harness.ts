/** A throwaway knowledge base with the knob of motion-inside-parts.ts (batch 47 item 6). Tests only. */
import type { MotionView } from "@niulang/core";
import { buildInside } from "./motion-inside-parts.ts";
import { strengthKb } from "./strength-harness.ts";
import { stopMotion } from "./motion.ts";

export async function insideKb() {
  const k = await strengthKb("niulang,niulang-motion");
  return { ...k, ...(await buildInside(k.b)), close: async () => { await stopMotion(); await k.close(); },
    moving: async (item: string): Promise<MotionView> => {
      let v = await k.b.call("niulang.motion.run", { item });
      while (v.job && (v.job.state === "running" || v.job.state === "stopping")) { await new Promise((ok) => setTimeout(ok, 100)); v = await k.b.call("niulang.motion.get", { item }); }
      if (v.job) throw new Error(v.job.error ?? v.job.state);
      return v;
    } };
}
