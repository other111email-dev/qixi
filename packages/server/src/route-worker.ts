/**
 * The autorouter's worker (D0282, D0252): `@zhinu/board`'s grid router in a process of its own, so a long
 * route has its own memory, can be stopped (Stop → "cancel" → the router stops between nets and returns
 * what it has) and can't hang the session. Speaks the Qixi worker line protocol (`qixi-worker/1`).
 *
 * Request "autoroute": { db: Layout (JSON), inputs: RuleInputs, options } → AutorouteResult.
 * Run by the job runner as `node route-worker.ts`.
 */
import { createInterface } from "node:readline";
import { autoroute, type AutorouteOptions, migrateLayout, resolveRules, type RuleInputs } from "@zhinu/board";

const PROTOCOL = "qixi-worker/1"; // @zhinu/core WORKER_PROTOCOL
const send = (msg: unknown) => process.stdout.write(`${JSON.stringify(msg)}\n`);
const stop = new Set<string>();

send({ type: "ready", protocol: PROTOCOL, title: "Zhinü autorouter (grid maze router)", lines: ["router: grid A*, rip-up and retry (D0282)"] });
const rl = createInterface({ input: process.stdin });
rl.on("line", (line) => {
  let msg: { type: string; id?: string; method?: string; params?: unknown };
  try {
    msg = JSON.parse(line);
  } catch {
    return;
  }
  if (msg.type === "stop") process.exit(0);
  if (msg.type === "cancel" && msg.id) {
    stop.add(msg.id);
    return;
  }
  if (msg.type !== "request" || !msg.id) return;
  const id = msg.id;
  void (async () => {
    try {
      if (msg.method !== "autoroute") throw new Error(`The route worker doesn't know "${msg.method}"`);
      const p = msg.params as { db: unknown; inputs: RuleInputs; options: Omit<AutorouteOptions, "shouldStop" | "onProgress" | "pause"> };
      const db = migrateLayout(p.db);
      const rules = resolveRules(db, p.inputs);
      const result = await autoroute(db, rules, { ...p.options, shouldStop: () => stop.has(id), pause: () => new Promise((r) => setImmediate(r)), onProgress: (pr) => send({ type: "progress", id, fraction: pr.fraction, text: pr.text }) });
      // A stopped route still answers: what it made before Stop is the person's to keep or drop.
      send({ type: "result", id, result });
    } catch (e) {
      send({ type: "error", id, message: (e as Error).message });
    } finally {
      stop.delete(id);
    }
  })();
});
rl.on("close", () => process.exit(0));
