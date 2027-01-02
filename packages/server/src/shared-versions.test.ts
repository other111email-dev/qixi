/**
 * Versions of shared parts (Qixi Q0573) through the session's commands: a cell stays on the version it was made with
 * until a person or their agent takes the newer one there. From a local copy of the library, no network.
 */
import { execFileSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { gzipSync } from "node:zlib";
import { type Actor, connectSession, releaseCellsFor, releaseCheck, type SessionClient } from "@zhinu/core";
import { libraryFilePath } from "@zhinu/kb-host";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { kicadFootprintDir } from "./export.ts";
import { serve } from "./index.ts";
import { PartLibraries } from "./part-libraries.ts";
import { modelHash } from "./shared-library/rules.mjs";
import { cellFor, keepVersion, keptFolder, keptVersions, modelsFor, versionIn } from "./shared-library/versions.ts";
import { listProjects } from "@zhinu/kb-host";
import { packProject } from "./project-copy/pack.ts";
import { unpackProject } from "./project-copy/unpack.ts";
import { fileHash } from "./shared-library/digest.ts";

vi.setConfig({ testTimeout: 120_000, hookTimeout: 120_000 });
process.env.ZHINU_AGENT_EDITS = "propose";

const FIX = fileURLToPath(new URL("../../../fixtures/", import.meta.url));
const tmp = mkdtempSync(join(tmpdir(), "qixi-versions-")), repo = join(tmp, "repo"), tarball = join(tmp, "library.tar.gz");
const GL = "LDR-EX1", part = (...p: string[]) => join(repo, "parts", GL, ...p);
const ben: Actor = { kind: "human", id: "Ben" }, bot: Actor = { kind: "agent", id: "bot", model: "test-model", provider: "test", onBehalfOf: "Ben" };
const git = (...a: string[]) => execFileSync("git", ["-C", repo, "-c", "user.name=t", "-c", "user.email=t", "-c", "commit.gpgsign=false", ...a], { maxBuffer: 1e8 });
const change = (file: string, from: string | RegExp, to: string) => {
  const was = readFileSync(file, "utf8"), now = was.replace(from, to);
  if (now === was) throw new Error(`nothing to change in ${file}`);
  writeFileSync(file, now);
};
const publish = () => {
  git("add", "-A");
  git("commit", "-qm", "x", "--allow-empty");
  writeFileSync(tarball, gzipSync(git("archive", "--prefix=l/", "HEAD")));
};
/** The next version of the part: `r10` in its model, a longer pin in its symbol. */
function release(version: number, note: string, r10: string, mistakeIn4?: string) {
  change(part("README.md"), /^revision: \d+$/m, `revision: ${version}`);
  change(part("README.md"), /^provenance:$/m, `  - revision: ${version}\n    at: 2026-12-31T00:00:00.000Z\n    by: someone\n    note: ${note}\nprovenance:`);
  if (mistakeIn4) change(part("README.md"), /(- revision: 4\n(?: {4}.*\n)*)/, `$1    mistake: ${mistakeIn4}\n`);
  change(part("views/models/fitted/fitted.lib"), /pr10=\w+/, `pr10=${r10}`);
  const entry = part("views/models/fitted/entry.json"), doc = JSON.parse(readFileSync(entry, "utf8"));
  doc.validation.modelHash = modelHash(doc, readFileSync(part("views/models/fitted/fitted.lib"), "utf8"));
  writeFileSync(entry, `${JSON.stringify(doc, null, 2)}\n`);
  const symbol = JSON.parse(readFileSync(part("views/symbol/symbol.json"), "utf8"));
  symbol.symbol.fields.Description = note;
  writeFileSync(part("views/symbol/symbol.json"), `${JSON.stringify(symbol, null, 2)}\n`);
  publish();
}

let kb = "", server: Server, s: SessionClient, agent: SessionClient;
const connect = (a: Actor) => connectSession(`ws://127.0.0.1:${(server.address() as AddressInfo).port}/rpc`, a, WebSocket as never);
const take = async () => s.call("libraries.getShared", { take: (await s.call("libraries.getShared", {})).state.offer!.commit });
const place = (x = 50.8) => s.call("libraries.place", { library: "shared", cell: GL, at: { x, y: 50.8 } });
const bindings = async () => Object.values((await s.call("libraries.stack", {})).bindings).map((b) => b.revision);
/** The descriptions of the symbols the parts are drawn with. */
const drawn = async () => [...new Set(Object.values((await s.call("state.get", {}))!.project.sheets).flatMap((d) => d.symbols.map((x) => d.libSymbols[x.libId]?.fields["Description"])))];
const r10 = async () => {
  const project = (await s.call("state.get", {}))!.project;
  return modelsFor(kb, project).filter((m) => m.doc.cell === "shared-ldr-ex1").map((m) => /pr10=(\w+)/.exec(m.text)![1]);
};

beforeAll(async () => {
  const saved = process.env["QIXI_SHARED_LIBRARY"];
  process.env["QIXI_SHARED_LIBRARY"] = tarball;
  process.env["ZHINU_CONFIG_DIR"] = mkdtempSync(join(tmp, "cfg-"));
  return () => void (saved === undefined ? delete process.env["QIXI_SHARED_LIBRARY"] : (process.env["QIXI_SHARED_LIBRARY"] = saved));
});
afterAll(() => rmSync(tmp, { recursive: true, force: true }));
beforeEach(async () => {
  rmSync(repo, { recursive: true, force: true });
  mkdirSync(repo);
  cpSync(join(FIX, "shared-library/parts"), join(repo, "parts"), { recursive: true });
  // Kept already, so it can be placed.
  change(part("README.md"), /^proposal:\n(?: .*\n)*/m, "");
  git("init", "-q");
  publish();
  kb = mkdtempSync(join(tmp, "kb-"));
  server = await serve(0, { fixtures: join(FIX, "kicad") }, { workspace: kb });
  s = await connect(ben);
  agent = await connect(bot);
  await take();
  await s.call("cell.create", { name: "light" });
  return () => {
    s.close();
    agent.close();
    server.close();
  };
});

describe("a cell stays on the version it was made with", () => {
  it("its symbol, model, 3D shape and the next part placed; a new cell gets the newest", async () => {
    await place();
    expect(await r10()).toEqual(["12k"]);
    expect((await s.call("libraries.versions", {})).parts).toMatchObject([{ cell: GL, parts: ["R1"], uses: 4, newest: 4, kept: true, changes: [] }]);

    release(5, "R10 corrected", "16k");
    const list = (await s.call("libraries.getShared", {})).state.offer!;
    expect(list.parts).toMatchObject([{ name: GL, change: "changed", from: 4, version: 5, changes: [{ version: 5, note: "R10 corrected" }] }]);
    await s.call("libraries.getShared", { take: list.commit });
    expect(versionIn(join(kb, "libraries/shared", `${GL}.cell`))).toBe(5);
    expect(keptVersions(kb, GL)).toEqual([4]);

    const project = (await s.call("state.get", {}))!.project, libs = new PartLibraries(() => kb);
    expect(await r10()).toEqual(["12k"]);
    expect(modelsFor(kb, undefined).find((m) => m.doc.cell === "shared-ldr-ex1")!.text).toContain("pr10=16k");
    const mine = cellFor(libs, project, "shared", GL);
    expect([mine.cell!.revision, mine.folder]).toEqual([4, keptFolder(GL, 4)]);
    expect(existsSync(join(kb, mine.folder, mine.cell!.views.model3d!.stored!.file))).toBe(true);
    // One version per cell: another one placed now is the same.
    await place(101.6);
    expect(await bindings()).toEqual([4, 4]);
    expect(await drawn()).not.toContain("R10 corrected");

    await s.call("cell.create", { name: "other" });
    await place();
    expect(await bindings()).toEqual([5]);
    expect(await drawn()).toEqual(["R10 corrected"]);
    // The library view lists one part, not its kept versions.
    expect((await s.call("libraries.cells", { library: "shared" })).cells.map((c) => c.name)).toEqual([GL]);
  });

  it("the newer one is offered with what changed, before and after; taken for the whole cell, and undone", async () => {
    await place();
    await place(101.6);
    release(5, "R10 corrected", "16k");
    await take();
    release(6, "Drawn longer", "17k");
    await take();
    expect(keptVersions(kb, GL)).toEqual([4, 5]);
    const [v] = (await s.call("libraries.versions", { cell: GL })).parts;
    expect(v).toMatchObject({ parts: ["R1", "R2"], uses: 4, newest: 6, kept: true, changes: [{ version: 5, note: "R10 corrected" }, { version: 6, note: "Drawn longer" }], after: { footprint: "OptoDevice:R_LDR_D13.8mm_P9.0mm_Vertical" } });
    expect(v!.what!.sort()).toEqual(["simulation model", "symbol"]);
    expect([v!.before!.symbol.fields["Description"] === v!.after!.symbol.fields["Description"], v!.after!.symbol.fields["Description"]]).toEqual([false, "Drawn longer"]);

    await expect(s.call("libraries.updateParts", { library: "shared", cell: GL, parts: ["R1"] })).rejects.toThrow(/one version of a shared part.*R1, R2/);
    expect(await s.call("libraries.updateParts", { library: "shared", cell: GL })).toMatchObject({ applied: true, updated: [{ reference: "R1" }, { reference: "R2" }] });
    expect([await bindings(), await r10(), await drawn()]).toEqual([[6, 6], ["17k"], ["Drawn longer"]]);
    await s.call("undo", {});
    expect([await bindings(), await r10()]).toEqual([[4, 4], ["12k"]]);
  });

  it.skipIf(!kicadFootprintDir())("another 3D shape in the newer version: said, and the cell keeps its own until it is taken (Q0593)", async () => {
    const ref = (await place()).reference!, libs = new PartLibraries(() => kb);
    const shape = async () => { const at = cellFor(libs, (await s.call("state.get", {}))!.project, "shared", GL); return readFileSync(libraryFilePath(join(kb, at.folder), at.cell!.views.model3d!.stored!.file), "utf8"); };
    const board = async () => {
      const now = () => s.call("models3d.chosenFor", { parts: [{ footprint: "OptoDevice:R_LDR_D6.4mm_P3.4mm_Vertical", mpns: [], ref }] });
      await vi.waitFor(async () => expect((await now()).reading).toBeUndefined(), 20_000);
      const { own, hash, placement } = (await now()).chosen[0]!; // its path changes: the version it keeps moves aside
      return { own, hash, placement };
    };
    const was = await shape(), before = await board();
    await vi.waitFor(() => expect(readdirSync(join(kb, "libraries/shared", `${GL}.cell`, "views/3d/imported")).some((f) => f.endsWith(".mesh"))).toBe(true), 20_000); // looked at: not an edit of the part
    const step = readdirSync(part("views/3d/imported")).find((f) => /\.step$/.test(f))!;
    change(part("views/3d/imported", step), /FILE_DESCRIPTION\(/, "/* another shape */ FILE_DESCRIPTION(");
    release(5, "Its lens redrawn", "16k");
    expect((await s.call("libraries.getShared", {})).state.offer!.parts[0]).toMatchObject({ name: GL, what: expect.arrayContaining(["3D shape"]) });
    await take();
    const [v] = (await s.call("libraries.versions", { cell: GL })).parts;
    expect(v!.what).toContain("3D shape");
    expect(await shape()).toBe(was);
    expect(await board()).toEqual(before);
    expect(before.own).toBe(true);
    await s.call("libraries.updateParts", { library: "shared", cell: GL });
    expect(await shape()).toContain("another shape");
  });

  it("an agent takes it where its edits apply; where they wait for the person, it asks them", async () => {
    await place();
    release(5, "R10 corrected", "16k");
    await take();
    const update = () => agent.call("libraries.updateParts", { library: "shared", cell: GL, why: "the corrected R10" });
    await expect(update()).rejects.toThrow(/Ask them to click "Use version 5 in this cell"/);
    expect([await bindings(), await r10()]).toEqual([[4], ["12k"]]);
    process.env.ZHINU_AGENT_EDITS = "apply";
    try {
      expect(await update()).toMatchObject({ applied: true });
    } finally {
      process.env.ZHINU_AGENT_EDITS = "propose";
    }
    expect([await bindings(), await r10()]).toEqual([[5], ["16k"]]);
  });

  it("a version with a known mistake: a warning, and nothing changes by itself", async () => {
    await place();
    release(5, "R10 corrected", "16k", "R10 is a tenth of the datasheet's");
    const list = (await s.call("libraries.getShared", {})).state.offer!;
    expect(list.parts[0]).toMatchObject({ mistake: "R10 is a tenth of the datasheet's" });
    await s.call("libraries.getShared", { take: list.commit });
    expect((await s.call("libraries.versions", {})).parts[0]).toMatchObject({ uses: 4, mistake: "R10 is a tenth of the datasheet's" });
    expect(await bindings()).toEqual([4]);
    const warned = async () => {
      const project = (await s.call("state.get", {}))!.project;
      const cells = await releaseCellsFor(project, (library, cell) => s.call("libraries.cell", { library, cell }).then((r) => r.cell));
      return releaseCheck(project, undefined, undefined, cells).warnings.filter((i) => i.kind === "mistaken-part").map((i) => i.text);
    };
    expect(await warned()).toEqual([expect.stringMatching(/^R1 is version 4 of shared:LDR-EX1.*a tenth of the datasheet's/)]);
    await s.call("libraries.updateParts", { library: "shared", cell: GL });
    expect(await warned()).toEqual([]);
  });

  it("a part edited here: cells go on with the library's version, which is kept first", async () => {
    await place();
    const { cell } = await s.call("libraries.cell", { library: "shared", cell: GL });
    await s.call("libraries.putCell", { library: "shared", cell: { ...cell, symbol: { ...cell.symbol, fields: { ...cell.symbol.fields, Description: "mine" } } } });
    expect(keptVersions(kb, GL)).toEqual([4]);
    expect((await s.call("libraries.versions", {})).parts[0]).toMatchObject({ uses: 4, newest: 5, kept: true });
    release(5, "R10 corrected", "16k");
    expect((await s.call("libraries.getShared", {})).state.offer!.parts).toMatchObject([{ name: GL, change: "yours" }]);
  });

  it("a project's file has the version the project was made with", async () => {
    await place();
    release(5, "R10 corrected", "16k");
    await take();
    await s.call("cell.create", { name: "other" }); // the first cell is saved when it is left
    const project = listProjects(kb)[0]!.folder, out = join(mkdtempSync(join(tmp, "out-")), "p.qixi"), into = mkdtempSync(join(tmp, "in-"));
    await packProject({ kb, project, chats: false, by: "Ben", at: "2026-12-31T00:00:00.000Z", out });
    const un = await unpackProject(out, into);
    expect(versionIn(join(un.kb, "libraries/shared", `${GL}.cell`))).toBe(4);
    expect(existsSync(join(un.kb, "_kb/shared-versions"))).toBe(false);
  });

  it("a part that changed without a new version is refused", async () => {
    change(part("README.md"), "## Known gaps\n", "## Known gaps\n\nOne more.\n");
    publish();
    const r = await s.call("libraries.getShared", {});
    expect(r).toMatchObject({ status: "current", state: { offer: { takes: 0, parts: [{ name: GL, change: "refused", why: expect.stringMatching(/without a new version \(still 4\)/) }] } } });
  });

  it("a version that isn't here is said, and the library's is used", async () => {
    await place();
    release(5, "R10 corrected", "16k");
    await take();
    rmSync(join(kb, "_kb/shared-versions"), { recursive: true });
    expect((await s.call("libraries.versions", {})).parts[0]).toMatchObject({ uses: 4, newest: 5, kept: false });
    expect(await r10()).toEqual(["16k"]);
  });
});

it("only the library's own files are kept as a version, once", () => {
  const at = join(kb, "libraries/shared", `${GL}.cell`), files = JSON.parse(readFileSync(join(kb, "_kb/shared-library.json"), "utf8")).parts[GL].files as Record<string, string>;
  writeFileSync(join(at, "README.md"), `${readFileSync(join(at, "README.md"), "utf8")}mine\n`);
  keepVersion(kb, GL, files);
  expect(keptVersions(kb, GL)).toEqual([]);
  keepVersion(kb, "../x", files);
  keepVersion(kb, GL, { ...files, "README.md": fileHash(readFileSync(join(at, "README.md"))) });
  expect(keptVersions(kb, GL)).toEqual([4]);
  writeFileSync(join(at, "README.md"), "---\nrevision: 4\n---\n");
  keepVersion(kb, GL, { "README.md": fileHash(readFileSync(join(at, "README.md"))) });
  expect(readFileSync(join(kb, keptFolder(GL, 4), GL, "README.md"), "utf8")).toContain("mine");
});
