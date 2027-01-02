/**
 * A cell's first open and first build, where the knowledge base is opened, indexed and written (batch 36 f4).
 * One process = one cold run: the first call is cold (nothing in memory; the saved index on disk), the next four warm.
 * Prints one JSON line of milliseconds. Use a copy of a real workspace: the write step writes into it.
 *
 *   node packages/kb-niulang/src/kb-open-bench.ts <kb copy> zhinu    # ecc83-pp: openZhinuKb (what kb.about / the
 *                                                                    # Knowledge panel ask), then writeNode of a fact
 *   node packages/kb-niulang/src/kb-open-bench.ts <kb copy> niulang  # floss pick: items.list, item.get, body.recompute
 */
import { writeNode } from "@zhinu/kb-host";
import { openZhinuKb } from "@zhinu/kb-zhinu";
import { makeHandlers } from "./handlers.ts";

const [root, app] = process.argv.slice(2);
if (!root || (app !== "zhinu" && app !== "niulang")) throw new Error("usage: kb-open-bench.ts <kb copy> zhinu|niulang");
const ms = async (f: () => Promise<unknown>) => {
  const t0 = performance.now();
  await f();
  return Math.round(performance.now() - t0);
};
const median = (xs: number[]) => [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)]!;
const out: Record<string, number> = {};
const steps = async (name: string, f: (i: number) => Promise<unknown>) => {
  const t = [];
  for (let i = 0; i < 5; i++) t.push(await ms(() => f(i)));
  out[`${name} cold`] = t[0]!;
  out[`${name} warm`] = median(t.slice(1));
};

if (app === "zhinu") {
  const fact = "projects/ecc83-pp/ecc83-pp.cell/knowledge/knowledge.jsonl";
  await steps("open", () => openZhinuKb(root));
  await steps("write", (i) => writeNode(root, { path: fact, node: { id: "fact-f4-bench", kind: "fact", about: [{ item: "ecc83-pp" }], title: "f4 bench", text: `run ${i}` } }, { kind: "human", id: "Ben" }, { open: openZhinuKb }));
} else {
  const h = makeHandlers(root, { writerKind: "human" });
  await steps("items.list", () => h["items.list"]({}));
  await steps("item.get", () => h["item.get"]({ item: "floss-pick" }));
  await steps("build", () => h["body.recompute"]({ body: "floss-pick-body", by: "Ben" }));
}
console.log(JSON.stringify(out));
process.exit(0);
