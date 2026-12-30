/** The list of a server's knowledge bases (Q0112). */
import { mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { severalKbs } from "@zhinu/server/several";
import { afterEach, beforeEach, expect, it } from "vitest";
import { awakeAtMost, severalSettings } from "./front-main.ts";
import { KbList } from "./kbs.ts";
import { envFor } from "./spawn-env.ts";

let top: string, o: { config: string; shared: string; dir: string };
beforeEach(() => {
  top = mkdtempSync(join(tmpdir(), "qixi-kbs-"));
  o = { config: join(top, "config"), shared: join(top, "kb"), dir: join(top, "kbs") };
  for (const d of Object.values(o)) mkdirSync(d);
});
afterEach(() => rmSync(top, { recursive: true, force: true }));
const file = () => join(o.config, "knowledge-bases.json");

it("the shared one is always there, where it was; new ones get folders of their own that only Qixi reads", () => {
  const l = new KbList(o);
  expect(l.list()).toEqual([{ id: "shared", name: "Global", folder: o.shared, config: join(o.config, "kbs", "shared") }]);
  const a = l.add({ name: "  Mei's \n parts ", by: "id-mei" });
  expect(a).toMatchObject({ name: "Mei's parts", by: "id-mei", folder: join(o.dir, a.id), config: join(o.config, "kbs", a.id) });
  expect(a.id).toMatch(/^[a-z0-9]{10}$/);
  for (const p of [a.folder, a.config]) expect(statSync(p).mode & 0o777).toBe(0o700);
  expect(statSync(file()).mode & 0o777).toBe(0o600);
  expect(new KbList(o).get(a.id)).toEqual(a);
  expect(readFileSync(file(), "utf8")).not.toContain(top);
  for (const name of ["", "  ", "x".repeat(61)]) expect(() => l.add({ name, by: "x" })).toThrow(/1 to 60/);
});

it("a file that is newer, damaged or leads elsewhere isn't used, and stays as it is", () => {
  const good = { id: "abc", name: "A", by: "x", at: "2026-12-27T00:00:00Z", people: [{ id: "x", level: "editor", keeps: true }] };
  for (const [f, why] of [
    [{ schemaVersion: 3, kbs: [] }, /newer Qixi/], [{ schemaVersion: 2, kbs: [], settings: { mostInOne: 5000 } }, /can't be read/], [{ schemaVersion: 2, kbs: [], settings: { everybodyLooks: "yes" } }, /can't be read/], [{ schemaVersion: 2, kbs: [{ ...good, paused: true }] }, /can't be read/], [{ schemaVersion: 1, kbs: [{ ...good, id: "../x" }] }, /can't be read/], [{ schemaVersion: 1, kbs: [{ ...good, id: "shared" }] }, /can't be read/],
    [{ schemaVersion: 1, kbs: [good, good] }, /can't be read/], [{ schemaVersion: 1, kbs: [{ ...good, people: [{ id: "x", level: "owner" }] }] }, /can't be read/], [{ schemaVersion: 1, kbs: [{ ...good, people: undefined }] }, /can't be read/], [{ kbs: [] }, /can't be read/],
  ] as const) {
    writeFileSync(file(), JSON.stringify(f));
    expect(() => new KbList(o), JSON.stringify(f)).toThrow(why);
    expect(readFileSync(file(), "utf8")).toBe(JSON.stringify(f));
  }
});

it("what the admin sets makes the file one that an older Qixi refuses; without it the file stays as it was", () => {
  const l = new KbList(o), a = l.add({ name: "A", by: "x" }), format = () => (JSON.parse(readFileSync(file(), "utf8")) as { schemaVersion: number }).schemaVersion;
  expect(format()).toBe(1);
  l.change(a.id, (k) => (k.paused = { at: "2026-12-28T00:00:00Z", by: "ada" }));
  expect([format(), new KbList(o).get(a.id)!.paused?.by]).toEqual([2, "ada"]);
  l.change(a.id, (k) => void delete k.paused);
  expect(format()).toBe(1);
  l.setSettings({ everybodyLooks: true, mostInOne: 2 });
  expect([format(), new KbList(o).settings]).toEqual([2, { everybodyLooks: true, mostInOne: 2 }]);
  for (const bad of [{ mostInOne: 1 }, { mostInOne: 201 }, { mostInOne: 2.5 }, { mostInOne: "9" as never }, { mostThrough: 0 }, { mostInOne: null as never }]) expect(() => l.setSettings(bad), JSON.stringify(bad)).toThrow(/Whole numbers/);
  // Two are there, the third is refused; with a smaller number than are in it, somebody can still be taken out and renamed.
  const more = (...ids: string[]) => l.change(a.id, (k) => void k.people.push(...ids.map((id) => ({ id, level: "viewer" as const }))));
  more("b");
  expect(() => more("c")).toThrow(/at most 2 people/);
  l.setSettings({ mostInOne: 10 });
  more("c", "d", "e");
  l.setSettings({ mostInOne: 3 });
  l.change(a.id, (k) => (k.name = "B"));
  l.change(a.id, (k) => (k.people = k.people.filter((p) => p.id !== "e")));
  expect(l.get(a.id)!.people!.map((p) => p.id)).toEqual(["x", "b", "c", "d"]);
  l.setSettings({ everybodyLooks: false });
  expect(new KbList(o).settings).toEqual({ mostInOne: 3 });
  l.setSettings({ mostInOne: 50, mostThrough: 60 });
  l.setSettings({ mostThrough: null });
  expect([format(), new KbList(o).settings]).toEqual([1, {}]);
});

it("a process gets its own folders, and none of the front's settings", () => {
  const l = new KbList(o), a = l.add({ name: "A", by: "x" }), env = { ZHINU_KB: o.shared, ZHINU_CONFIG_DIR: o.config, QIXI_PORT: "5173", QIXI_SEVERAL_KBS: "1", QIXI_SERVER: "1", QIXI_KBS_AWAKE: "3", ZHINU_WORKSPACE: "/other", HOME: "/h" };
  expect(envFor(a, env)).toEqual({ HOME: "/h", QIXI_KB_ID: a.id, NIULANG_LOCK_DIR: "/h/.cache/niulang/strength", QIXI_SERVER: "1", QIXI_SEVERAL_KBS: "1", QIXI_BEHIND_FRONT: "1", QIXI_PORT: "0", ZHINU_KB: a.folder, ZHINU_CONFIG_DIR: a.config, NIULANG_STRENGTH_DIR: join(a.config, "cache", "strength") });
  expect(envFor(l.get("shared")!, env)).toEqual({ HOME: "/h", QIXI_KB_ID: "shared", QIXI_SERVER: "1", QIXI_SEVERAL_KBS: "1", QIXI_BEHIND_FRONT: "1", QIXI_PORT: "0", ZHINU_KB: o.shared, ZHINU_CONFIG_DIR: join(o.config, "kbs", "shared") });
});

it("whether several are on: also in a process behind the front; a mistyped setting never reads as one", () => {
  const a = new KbList(o).add({ name: "A", by: "x" });
  expect([{}, { QIXI_SEVERAL_KBS: "" }, { QIXI_SEVERAL_KBS: "0" }].map((e) => severalKbs(e))).toEqual([false, false, false]);
  expect([{ QIXI_SEVERAL_KBS: "1" }, { QIXI_SEVERAL_KBS: "yes" }, envFor(a, { QIXI_SEVERAL_KBS: "1" })].map((e) => severalKbs(e))).toEqual([true, true, true]);
});

it("the settings: folders apart, whole numbers, and room for two beside the shared one on the smallest machine", () => {
  const env = { ZHINU_KB: o.shared, ZHINU_CONFIG_DIR: o.config };
  expect(severalSettings(env)).toMatchObject({ dir: o.dir, sleepMs: 15 * 60_000 });
  for (const dir of [o.shared, join(o.shared, "x"), o.config, top, "kbs"]) expect(() => severalSettings({ ...env, QIXI_KBS_DIR: dir }), dir).toThrow();
  expect(() => severalSettings({ ...env, QIXI_KBS_AWAKE: "0" })).toThrow(/whole number/);
  expect(() => severalSettings({ ...env, QIXI_KBS_AWAKE: "2" })).toThrow(/3 or more/);
  expect([awakeAtMost(512 * 2 ** 20), awakeAtMost(4 * 2 ** 30)]).toEqual([3, 5]);
  // Counted with what all may take together, where root says it (server-setup.sh, shares): 8 GB leave 6400 MB.
  expect([awakeAtMost(8 * 2 ** 30, 6400), severalSettings({ ...env, QIXI_KBS_AWAKE: "", QIXI_KBS_MEMORY_MB: "6400" }).max]).toEqual([10, 10]);
  // By another name of the shared one, in the middle of a path that isn't there yet, and the other way round.
  mkdirSync(o.shared, { recursive: true });
  symlinkSync(o.shared, join(top, "elsewhere"));
  for (const dir of ["elsewhere", "elsewhere/new/kbs"]) expect(() => severalSettings({ ...env, QIXI_KBS_DIR: join(top, dir) }), dir).toThrow(/have to be apart/);
  expect(() => severalSettings({ ...env, ZHINU_KB: join(top, "elsewhere", "kb"), QIXI_KBS_DIR: o.shared })).toThrow(/have to be apart/);
});
