/** A server with several knowledge bases, for whoever looks after it (Q0119): what the setup script and the disk need to know. */
import { existsSync, mkdirSync, mkdtempSync, readFileSync, statfsSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vitest";
import { AccessStore } from "@zhinu/server/access";
import { trySharedOne, withRoom } from "./front-main.ts";
import { KbList } from "./kbs.ts";
import { onServer } from "./terminal.ts";

const MB = 1024 * 1024;
const made = () => {
  const top = mkdtempSync(join(tmpdir(), "qixi-care-")), o = { config: join(top, "config"), shared: join(top, "kb"), dir: join(top, "kbs") };
  for (const d of [o.config, o.shared]) mkdirSync(d);
  const store = new AccessStore(o.config);
  store.invite({ person: "Ben", level: "owner", by: "test" });
  store.invite({ person: "Mei", level: "editor", by: "test" });
  const id = Object.fromEntries(store.people().map((p) => [p.name, p.id]));
  return { o, store, id, kbs: new KbList(o) };
};

it("room for the next backup is room for all of them, unless it is set", async () => {
  const { o, id, kbs } = made(), a = kbs.add({ name: "A", by: id["Mei"]! });
  writeFileSync(join(o.shared, "x"), Buffer.alloc(2 * MB));
  writeFileSync(join(a.folder, "x"), Buffer.alloc(3 * MB));
  expect((await withRoom(kbs, MB, {}))["QIXI_LIMIT_FREE_MB"]).toBe("6");
  // One that fills its own counts up to what one may take.
  expect((await withRoom(kbs, MB, { QIXI_LIMIT_KB_MB: "2" }))["QIXI_LIMIT_FREE_MB"]).toBe("5");
  const free = Number((await withRoom(kbs, MB, {}, new Map([["shared", { bytes: MB }], [a.id, { bytes: 1e15 }]])))["QIXI_LIMIT_FREE_MB"]), disk = statfsSync(o.shared);
  expect(free * MB).toBeLessThan((disk.blocks * disk.bsize) / 5);
  expect((await withRoom(kbs, MB, { QIXI_LIMIT_FREE_MB: "7" }))["QIXI_LIMIT_FREE_MB"]).toBe("7");
});

it("the front says of its version whether the shared one opens", async () => {
  const { o, kbs } = made(), said = () => JSON.parse(readFileSync(join(o.config, "started.json"), "utf8")) as unknown;
  let over = 0;
  await trySharedOne({ processes: { use: async () => ({ done: () => void over++ }) } } as never, kbs, o.config, "v2");
  expect([said(), over]).toEqual([{ schemaVersion: 1, release: "v2", shared: true }, 1]);
  // As scripts/server-setup.sh reads it.
  expect(readFileSync(join(o.config, "started.json"), "utf8")).toContain('"release":"v2","shared":true');
  await trySharedOne({ processes: { use: () => Promise.reject(new Error("no")) } } as never, kbs, o.config, "v3");
  expect(said()).toMatchObject({ release: "v3", shared: false });
});

it("whoever runs the machine sees them by their address, and removes only one that nobody has", async () => {
  const { o, store, id, kbs } = made();
  const mei = kbs.add({ name: "Mei's lamp", by: id["Mei"]!, own: true }), gone = kbs.add({ name: "Old", by: id["Ben"]! });
  kbs.change(gone.id, (k) => void (k.deleted = { at: new Date().toISOString(), by: id["Ben"]! }));
  mkdirSync(join(mei.folder, "_kb"));
  writeFileSync(join(mei.folder, "_kb/kb.json"), '{"kbSchemaVersion": 21}');
  const list = await onServer(o).list();
  expect(list.map((k) => [k.id, k.state, k.format])).toEqual([["shared", "in use", undefined], [mei.id, "in use", 21], [gone.id, "deleted", undefined]]);
  expect(JSON.stringify(list)).not.toMatch(/Mei|lamp|Old|Ben/);
  for (const [which, why] of [["shared", /no knowledge base/], ["../kb", /no knowledge base/], [mei.id, /has people in it/]] as const) {
    expect(() => onServer(o).check(which), which).toThrow(why);
    expect(() => onServer(o).delete(which), which).toThrow(why);
  }
  onServer(o).delete(gone.id);
  expect([existsSync(gone.folder), existsSync(gone.config), new KbList(o).deleted()]).toEqual([false, false, []]);
  store.removePerson("Mei");
  expect((await onServer(o).list()).map((k) => k.state)).toEqual(["in use", "nobody left"]);
  onServer(o).delete(mei.id);
  expect([existsSync(mei.folder), existsSync(o.shared)]).toEqual([false, true]);
});
