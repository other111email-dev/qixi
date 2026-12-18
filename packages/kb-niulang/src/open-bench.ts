/**
 * Open-item benchmark (batch 19 item 8): times what the app asks for when it opens an item (items.list, then
 * item.get + body.get per body, or assembly.get, then fit.check for an assembly), cold and again warm, over a
 * knowledge base: `node packages/kb-niulang/src/open-bench.ts <kb dir> [item ids…]`. Use a copy of a real workspace.
 */
import { makeHandlers } from "./handlers.ts";

const root = process.argv[2];
if (!root) throw new Error("usage: open-bench.ts <kb dir> [item ids…]");
const h = makeHandlers(root, { writerKind: "human" });
const t = async <T>(f: () => Promise<T>): Promise<[number, T]> => {
  const t0 = performance.now();
  const r = await f();
  return [Math.round(performance.now() - t0), r];
};
const [lms, items] = await t(() => h["items.list"]({}));
console.log(`items.list ${lms} ms (${items.length} items)`);
const want = process.argv.slice(3);
const pick = want.length ? items.filter((i) => want.includes(i.id)) : items;
for (const pass of ["cold", "warm"]) {
  for (const i of pick) {
    const parts: string[] = [];
    const t0 = performance.now();
    try {
      if (i.cellKind === "assembly") {
        const [ms] = await t(() => h["assembly.get"]({ item: i.id }));
        parts.push(`assembly.get ${ms}`);
        const [fms] = await t(() => h["fit.check"]({ assembly: i.id }).catch((e: Error) => e.message));
        parts.push(`fit.check ${fms}`);
      } else {
        const [ms, v] = await t(() => h["item.get"]({ item: i.id }));
        parts.push(`item.get ${ms}`);
        for (const b of v.bodies) {
          const [bms] = await t(() => h["body.get"]({ body: b.body.id }).catch(() => undefined));
          parts.push(`body.get(${b.body.id}) ${bms}`);
        }
      }
    } catch (e) {
      parts.push(`failed: ${(e as Error).message}`);
    }
    console.log(`${pass} ${i.id.padEnd(28)} ${Math.round(performance.now() - t0).toString().padStart(6)} ms  ${parts.join(", ")}`);
  }
}
process.exit(0);
