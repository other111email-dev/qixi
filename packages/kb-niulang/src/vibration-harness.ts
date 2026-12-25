/** Runs a part's natural frequencies and waits (Niulang 0261). Tests only. */
import type { VibrationView } from "@niulang/core";
import type { StrengthKb } from "./strength-harness.ts";

export async function runVibration(k: StrengthKb, item: string): Promise<VibrationView> {
  let v = await k.b.call("niulang.vibration.run", { item });
  while (v.job && (v.job.state === "running" || v.job.state === "stopping")) {
    await new Promise((ok) => setTimeout(ok, 200));
    v = await k.b.call("niulang.vibration.get", { item });
  }
  if (v.job) throw new Error(v.job.error ?? v.job.state);
  return v;
}
