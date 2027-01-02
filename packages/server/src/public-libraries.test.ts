/**
 * Get libraries (Qixi Q0577, Q0580) through the session's commands: the shared parts and JLC parts in one download, each
 * taken by itself; a part that moves from one to the other is still found by the design that uses it, on the version it
 * was made with; categories, and a library's own tags; a library that lists another's cell by link.
 */
import { execFileSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { gzipSync } from "node:zlib";
import { type Actor, connectSession, type SessionClient } from "@zhinu/core";
import { afterAll, beforeEach, expect, it, vi } from "vitest";
import { serve } from "./index.ts";

vi.setConfig({ testTimeout: 120_000 });
const FIX = fileURLToPath(new URL("../../../fixtures/", import.meta.url));
const tmp = mkdtempSync(join(tmpdir(), "qixi-public-"));
const repo = join(tmp, "repo"), tarball = join(tmp, "library.tar.gz"), GL = "LDR-EX1";
const saved = { src: process.env["QIXI_SHARED_LIBRARY"], cfg: process.env["ZHINU_CONFIG_DIR"] };
const git = (...a: string[]) => execFileSync("git", ["-C", repo, "-c", "user.name=t", "-c", "user.email=t", "-c", "commit.gpgsign=false", ...a], { encoding: "utf8" });
const edit = (file: string, from: string | RegExp, to: string) => {
  const was = readFileSync(file, "utf8"), now = was.replace(from, to);
  if (now === was) throw new Error(`nothing to change in ${file}`);
  writeFileSync(file, now);
};
function publish() {
  git("add", "-A");
  git("commit", "-qm", "x", "--allow-empty");
  writeFileSync(tarball, gzipSync(execFileSync("git", ["-C", repo, "archive", "--prefix=qixi-library-main/", "HEAD"], { maxBuffer: 1e8 })));
}
/** The library repository after its split: the part is on JLC's list, so it is in `jlc-parts/`, with the same id and its next version. */
function moveToJlc() {
  mkdirSync(join(repo, "jlc-parts"));
  cpSync(join(repo, "parts/README.md"), join(repo, "jlc-parts/README.md"));
  for (const [a, b] of [[/^id: .*$/m, "id: library-jlc-parts"], [/^name: shared$/m, "name: jlc-parts"], [/^title: .*$/m, "title: JLC parts\ntagFields:\n  - field: manufacturer"]] as const) edit(join(repo, "jlc-parts/README.md"), a, b);
  renameSync(join(repo, "parts", GL), join(repo, "jlc-parts", GL));
  const readme = join(repo, "jlc-parts", GL, "README.md");
  edit(readme, /^library: shared$/m, "library: jlc-parts");
  edit(readme, /^revision: 4$/m, "revision: 5");
  edit(readme, /^provenance:$/m, "  - revision: 5\n    at: 2027-01-01T00:00:00.000Z\n    by: someone\n    note: Moved to JLC parts\nprovenance:");
}

const ben: Actor = { kind: "human", id: "Ben" };
let kb = "", s: SessionClient;
const here = (...p: string[]) => existsSync(join(kb, ...p));
const look = () => s.call("libraries.getShared", {});
const take = async (library: string) => s.call("libraries.getShared", { library, take: (await look()).state.libraries.find((l) => l.offer)!.offer!.commit });

beforeEach(async () => {
  rmSync(repo, { recursive: true, force: true });
  mkdirSync(repo);
  cpSync(join(FIX, "shared-library/parts"), join(repo, "parts"), { recursive: true });
  edit(join(repo, "parts", GL, "README.md"), /^proposal:\n(?: .*\n)*/m, "");
  git("init", "-q");
  publish();
  process.env["QIXI_SHARED_LIBRARY"] = tarball;
  process.env["ZHINU_CONFIG_DIR"] = mkdtempSync(join(tmp, "cfg-"));
  kb = mkdtempSync(join(tmp, "kb-"));
  const server: Server = await serve(0, { fixtures: join(FIX, "kicad") }, { workspace: kb });
  s = await connectSession(`ws://127.0.0.1:${(server.address() as AddressInfo).port}/rpc`, ben, WebSocket as never);
  return () => {
    s.close();
    server.close();
  };
});
afterAll(() => {
  for (const [k, v] of [["QIXI_SHARED_LIBRARY", saved.src], ["ZHINU_CONFIG_DIR", saved.cfg]] as const) if (v === undefined) delete process.env[k]; else process.env[k] = v;
  rmSync(tmp, { recursive: true, force: true });
});

it("a part that moves from Shared to JLC parts is still found by the design that uses it, on its version", async () => {
  await take("shared");
  expect(here("libraries/shared", `${GL}.cell`, "README.md")).toBe(true);
  await s.call("cell.create", { name: "light" });
  await s.call("libraries.place", { library: "shared", cell: GL, at: { x: 50.8, y: 50.8 } });

  moveToJlc();
  publish();
  const { state } = await look();
  expect(state.libraries.map((l) => [l.library, l.offer?.parts.map((p) => [p.name, p.change, p.movedTo])])).toEqual([["jlc-parts", [[GL, "new", undefined]]], ["shared", [[GL, "gone", "jlc-parts"]]]]);
  // It stays where it was until its new home is here.
  await expect(s.call("libraries.cell", { library: "shared", cell: GL })).resolves.not.toHaveProperty("library");
  const r = await take("jlc-parts");
  expect(r.status).toBe("taken");
  expect([here("libraries/shared", `${GL}.cell`), here("libraries/jlc-parts", `${GL}.cell`), here("_kb/shared-versions", GL, "4", GL, "README.md")]).toEqual([false, true, true]);
  expect(r.state.libraries.map((l) => [l.library, l.installed?.parts])).toEqual([["jlc-parts", 1], ["shared", 0]]);

  // The design's link still says shared, and is followed; its version is the one it was made with, and the new one is offered.
  expect(Object.values((await s.call("libraries.stack", {})).bindings)).toMatchObject([{ library: "shared", cell: GL, revision: 4 }]);
  expect(await s.call("libraries.cell", { library: "shared", cell: GL })).toMatchObject({ library: "jlc-parts", cell: { revision: 5 } });
  expect((await s.call("libraries.versions", {})).parts).toMatchObject([{ library: "jlc-parts", cell: GL, parts: ["R1"], uses: 4, newest: 5, kept: true }]);
  // The part lookup of a design that looks in the shared parts looks there too (this part is a proposal, so no lookup offers it).
  await s.call("dispatch", { commands: { type: "libraries.setStack", args: { stack: [{ library: "shared", policy: "prefer" }, { library: "generic", policy: "prefer" }] } } });
  expect((await s.call("libraries.find", { text: "LDR-EX1C" })).stack.map((e) => e.library).slice(0, 2)).toEqual(["shared", "jlc-parts"]);
  await s.call("libraries.updateParts", { library: "shared", cell: GL });
  expect(Object.values((await s.call("libraries.stack", {})).bindings)).toMatchObject([{ library: "jlc-parts", cell: GL, revision: 5 }]);
});

it("an edited part doesn't leave when its library moves it", async () => {
  await take("shared");
  const readme = join(kb, "libraries/shared", `${GL}.cell`, "README.md");
  writeFileSync(readme, `${readFileSync(readme, "utf8")}\nMy own note.\n`);
  moveToJlc();
  publish();
  // Named as edited, not only as gone.
  const shared = (await look()).state.libraries.find((l) => l.library === "shared")!;
  expect(shared.offer!.parts).toMatchObject([{ name: GL, change: "yours", movedTo: "jlc-parts", why: expect.stringMatching(/^edited here: its page; the library's own is in JLC parts now$/) }]);
  await take("jlc-parts");
  expect(readFileSync(readme, "utf8")).toContain("My own note.");
});

it("a part whose file was deleted here is named as edited too when its library moves it", async () => {
  await take("shared");
  rmSync(join(kb, "libraries/shared", `${GL}.cell`, "views/datasheet/data/outline.csv"));
  moveToJlc();
  publish();
  const shared = (await look()).state.libraries.find((l) => l.library === "shared")!;
  expect(shared.offer!.parts).toMatchObject([{ name: GL, change: "yours", why: expect.stringMatching(/^edited here: /) }]);
});

it("a cell is under each of its categories, and has its library's tags", async () => {
  moveToJlc();
  edit(join(repo, "jlc-parts", GL, "README.md"), /^ {2}- LDR$/m, "  - LDR\n  - tag:Approved");
  publish();
  await take("jlc-parts");
  const categories = (await s.call("libraries.categories", { library: "jlc-parts" })).categories;
  expect(categories.map((c) => c.name).sort()).toEqual(["resistor", "sensor"]);
  for (const category of ["resistor", "sensor"]) expect((await s.call("libraries.cells", { library: "jlc-parts", category })).cells).toMatchObject([{ name: GL, tags: { Approved: 1 } }]);
  expect((await s.call("libraries.list", {})).libraries.find((l) => l.name === "jlc-parts")).toMatchObject({ tagFields: [{ field: "manufacturer" }] });
  expect((await s.call("libraries.cells", { library: "jlc-parts", category: "ic" })).cells).toEqual([]);
});

it("a library lists another library's cell by link, never as a copy", async () => {
  await take("shared");
  await s.call("libraries.create", { name: "mine" });
  await s.call("libraries.link", { library: "mine", from: "shared", cell: GL });
  expect(here("libraries/mine", `${GL}.cell`)).toBe(false);
  expect(JSON.parse(readFileSync(join(kb, "libraries/mine/links.json"), "utf8"))).toEqual({ schemaVersion: 1, kind: "library-links", cells: [{ name: GL, id: "shared-ldr-ex1", library: "shared" }] });
  expect((await s.call("libraries.cells", { library: "mine" })).cells).toMatchObject([{ name: GL, library: "shared" }]);
  expect(await s.call("libraries.cell", { library: "mine", cell: GL })).toMatchObject({ library: "shared" });
  await s.call("libraries.link", { library: "mine", from: "shared", cell: GL, remove: true });
  expect([here("libraries/mine/links.json"), here("libraries/shared", `${GL}.cell`)]).toEqual([false, true]);
});

it("another library whose page is still in the public format is taken; one in a format nobody knows is refused, with nothing taken", async () => {
  moveToJlc();
  const page = join(repo, "jlc-parts/README.md");
  edit(page, /^schemaVersion: \d+$/m, "schemaVersion: 9"); // what is public while this Qixi writes a newer one (rules.mjs PUBLIC)
  publish();
  expect((await take("jlc-parts")).status).toBe("taken");
  expect(here("libraries/jlc-parts", `${GL}.cell`, "README.md")).toBe(true);
  for (const unknown of [8, 99]) {
    edit(page, /^schemaVersion: \d+$/m, `schemaVersion: ${unknown}`);
    publish();
    await expect(look()).rejects.toThrow(new RegExp(`jlc-parts/README\\.md: library format ${unknown}.*Nothing was taken`));
  }
});

it("a published part with model results in the older form is taken; its checks are judged from what was measured", async () => {
  const file = join(repo, "parts", GL, "views/models/fitted/entry.json");
  const publishWith = (change: (q: Record<string, unknown>, check: number) => void) => {
    const d = JSON.parse(readFileSync(file, "utf8"));
    d.validation.checks.forEach((c: { points: Record<string, unknown>[] }, i: number) => c.points.forEach((q) => change(q, i)));
    writeFileSync(file, JSON.stringify(d, null, 2));
    publish();
  };
  const was = JSON.parse(readFileSync(file, "utf8")).validation.checks.map((c: { pass: boolean }) => c.pass) as boolean[];
  expect(was[0]).toBe(true);
  publishWith((q, i) => {
    delete q["allowed"];
    delete q["from"];
    if (i === 0) delete q["got"]; // it says it passed, and not on what
  });
  expect((await take("shared")).status).toBe("taken");
  const { models } = await s.call("sim.model.list", {}), m = models.find((x) => x.doc.cell === `library-shared-${GL.toLowerCase()}` || x.path.includes(`/${GL}.cell/`))!;
  expect(m.doc.validation!.checks.map((c) => c.pass)).toEqual([false, ...was.slice(1)]);
  expect(m.doc.validation!.checks[0]!.points[0]).toMatchObject({ got: null, pass: false });
  expect(m.doc.validation!.checks[1]!.points[0]!.allowed).toBeGreaterThan(0);
  expect(m.checksPass).toBe(false);
});
