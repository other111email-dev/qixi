/**
 * The zone filler's worker (D0286, D0252): `@zhinu/board`'s fillZones in a process of its own, so a big
 * board's refill doesn't hold up the session (ecc83 takes seconds; big boards much longer) and Stop can end
 * it. Speaks the Qixi worker line protocol (`qixi-worker/1`), as route-worker.ts.
 *
 * Request "fill": { db: Layout (JSON), inputs: RuleInputs, zones?: number[] } → PourReport.
 */
import { createInterface } from "node:readline";
import { fillZones, migrateLayout, resolveRules, type RuleInputs } from "@zhinu/board";

const PROTOCOL = "qixi-worker/1"; // @zhinu/core WORKER_PROTOCOL
const send = (msg: unknown) => process.stdout.write(`${JSON.stringify(msg)}\n`);

send({ type: "ready", protocol: PROTOCOL, title: "Zhinü zone filler", lines: ["filler: after KiCad's ZONE_FILLER (D0286)"] });
const rl = createInterface({ input: process.stdin });
rl.on("line", (line) => {
  let msg: { type: string; id?: string; method?: string; params?: unknown };
  try {
    msg = JSON.parse(line);
  } catch {
    return;
  }
  if (msg.type === "stop") process.exit(0);
  if (msg.type === "cancel") process.exit(0); // a fill has no half-way result worth keeping
  if (msg.type !== "request" || !msg.id) return;
  const id = msg.id;
  try {
    if (msg.method !== "fill") throw new Error(`The pour worker doesn't know "${msg.method}"`);
    const p = msg.params as { db: unknown; inputs: RuleInputs; zones?: number[] };
    const db = migrateLayout(p.db);
    const r = fillZones(db, resolveRules(db, p.inputs), p.zones?.length ? { zones: p.zones } : {});
    send({ type: "result", id, result: r });
  } catch (e) {
    send({ type: "error", id, message: (e as Error).message });
  }
});
rl.on("close", () => process.exit(0));
