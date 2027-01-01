/**
 * The core of AIs in rooms (Qixi Q0220) can leave Qixi: it imports nothing outside its own folder, so no CAD, session, server
 * or web, and names none of the browser's or Node's own things. That it runs without Qixi, its own tests show: their room, AI, store and clock are made up.
 */
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import vm from "node:vm";
import { build, type Rollup } from "vite";
import { expect, it } from "vitest";

const CORE = join(import.meta.dirname, "../../packages/rooms-core"), SRC = join(CORE, "src");

it("imports only its own files and depends on nothing", () => {
  const files = readdirSync(SRC).filter((f) => f.endsWith(".ts") && !f.endsWith(".test.ts"));
  expect(files.length).toBeGreaterThan(3);
  for (const f of files) {
    const text = readFileSync(join(SRC, f), "utf8");
    for (const [, from] of text.matchAll(/(?:from|import)\s*\(?\s*["']([^"']+)["']/g)) {
      expect(from, `${f} imports ${from}`).toMatch(/^\.\/[\w-]+\.ts$/);
      const to = join(dirname(join(SRC, f)), from!);
      expect(existsSync(to) && !relative(SRC, to).startsWith(".."), `${f} imports ${from}`).toBe(true);
    }
  }
  const p = JSON.parse(readFileSync(join(CORE, "package.json"), "utf8")) as Record<string, unknown>;
  expect(p["dependencies"] ?? p["devDependencies"] ?? p["peerDependencies"]).toBeUndefined();
});

it("runs with nothing but standard JavaScript", async () => {
  const out = (await build({ root: CORE, logLevel: "silent", configFile: false, build: { write: false, minify: false, target: "es2022", rollupOptions: { input: join(SRC, "index.ts"), preserveEntrySignatures: "exports-only", output: { format: "iife", name: "rooms" } } } })) as Rollup.RollupOutput | Rollup.RollupOutput[];
  const code = (Array.isArray(out) ? out[0]! : out).output.find((o) => o.type === "chunk")!.code, sandbox = vm.createContext({});
  vm.runInContext(code, sandbox);
  const said = vm.runInContext(`(() => {
    let state = rooms.emptyState(), n = 0, hear;
    const all = [], ben = { id: "b", name: "Ben" };
    const m = new rooms.Members({
      newId: () => "i" + ++n, clock: { now: () => 1e12, after: () => () => {} }, store: { get: () => state, change: (f) => f(state) },
      ais: { of: () => ({ model: "m", lent: false, goesTo: "x" }), ask: async (q) => ({ text: "yes", model: "m" }) },
      rooms: { title: () => "T", read: () => all, mayWrite: () => true, called: (r, m) => (/@Claude/.test(m.text) ? [{ id: "c", name: "Claude", ai: "x", by: ben }] : []), may: () => "yes", listen: (f) => (hear = f), changed: () => {}, write: (r, a) => { const s = { id: "a", at: "", by: { id: a.member.id, name: a.member.name, kind: "member" }, text: a.text, to: a.to }; all.push(s); return s; } },
    });
    const q = { id: "q", at: "", by: { ...ben, kind: "person" }, text: "@Claude?" };
    all.push(q);
    hear("r", q);
    return all;
  })()`, sandbox) as { text: string }[];
  await expect.poll(() => said.map((x) => x.text)).toEqual(["@Claude?", "yes"]);
}, 60_000);
