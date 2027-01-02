/**
 * Get shared parts (Qixi Q0057, batch 43 l2) through the session's commands, from a local copy of the library's
 * repository (fixtures/shared-library/parts, archived by git as GitHub does). No network: the "no server" cases use a
 * closed port of this computer.
 */
import { execFileSync } from "node:child_process";
import { chmodSync, cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { gzipSync } from "node:zlib";
import { type Actor, connectSession, type SessionClient, type SharedLibraryState, type SharedPartChange } from "@zhinu/core";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { serve as serveQixi } from "./index.ts";
import { upgradeLibraryFolder } from "./library-migrate.ts";
import { digestLibrary } from "./shared-library/digest.ts";
import { SharedLibrary, worker } from "./shared-library/host.ts";
import { SHARED_RECORD } from "./shared-library/plan.ts";
import type { LibraryEntry } from "./shared-library/rules.mjs";
import { MAX_DOWNLOAD, MAX_UNPACKED, unpackLibrary } from "./shared-library/unpack.ts";

// Each look starts a worker from source; several in one test take over 30 s when the machine is busy (30.4 s, 2026-12-23).
vi.setConfig({ testTimeout: 120_000 });

const FIX = fileURLToPath(new URL("../../../fixtures/shared-library/", import.meta.url));
const tmp = mkdtempSync(join(tmpdir(), "qixi-shared-"));
const repo = join(tmp, "repo"), tarball = join(tmp, "library.tar.gz");
const GL = "LDR-EX1", COPY = "LDR-EX2"; // made up (qixi-library's tools/make-sample.mjs)
const git = (...a: string[]) => execFileSync("git", ["-C", repo, "-c", "user.name=t", "-c", "user.email=t", "-c", "commit.gpgsign=false", "-c", "core.autocrlf=false", ...a], { encoding: "utf8" }).trim();
const at = (...p: string[]) => join(repo, "parts", ...p);

/** A part's next version, with its line (Q0573). */
function nextVersion(part: string, note = "Changed in a test", more = "") {
  const v = Number(/^revision: (\d+)$/m.exec(readFileSync(at(part, "README.md"), "utf8"))![1]) + 1;
  edit(at(part, "README.md"), /^revision: \d+$/m, `revision: ${v}`);
  edit(at(part, "README.md"), /^provenance:$/m, `  - revision: ${v}\n    at: 2026-12-31T00:00:00.000Z\n    by: someone\n    note: ${note}\n${more}provenance:`);
}
/** Commit the repo as it is and archive it, as GitHub's download is made. A changed part gets its next version, as the library's check asks. */
function publish(bump = true): string {
  git("add", "-A");
  const changed = git("diff", "--cached", "--name-only", "--diff-filter=MDA", "HEAD", "--", "parts").split("\n").flatMap((f) => f.split("/").length > 2 ? [f.split("/")[1]!] : []);
  if (bump) for (const p of new Set(changed)) if (existsSync(at(p)) && git("ls-tree", "HEAD", `parts/${p}/README.md`) && !/^[+]revision:/m.test(git("diff", "--cached", "HEAD", "--", `parts/${p}/README.md`))) nextVersion(p);
  git("add", "-A");
  git("commit", "-qm", "x", "--allow-empty");
  writeFileSync(tarball, gzipSync(execFileSync("git", ["-C", repo, "archive", "--prefix=qixi-library-main/", "HEAD"], { maxBuffer: 1e8 })));
  return git("rev-parse", "HEAD");
}
const edit = (file: string, from: string | RegExp, to: string) => {
  const was = readFileSync(file, "utf8"), now = was.replace(from, to);
  if (now === was) throw new Error(`nothing to change in ${file}`);
  writeFileSync(file, now);
};
/** A second good part: the first under another name, without its model and 3D shape. */
function secondPart() {
  cpSync(at(GL), at(COPY), { recursive: true });
  for (const v of ["models", "3d"]) rmSync(at(COPY, "views", v), { recursive: true });
  for (const f of readdirSync(at(COPY), { recursive: true, encoding: "utf8" })) {
    const file = at(COPY, f);
    if (statSync(file).isFile()) writeFileSync(file, readFileSync(file, "utf8").replaceAll(GL, COPY).replaceAll(GL.toLowerCase(), COPY.toLowerCase()));
  }
}

const ben: Actor = { kind: "human", id: "Ben" };
const bot: Actor = { kind: "agent", id: "bot", model: "test-model", provider: "test", onBehalfOf: "Ben" };
const saved = { src: process.env["QIXI_SHARED_LIBRARY"], cfg: process.env["ZHINU_CONFIG_DIR"] };
let kb = "", server: Server, s: SessionClient;
const open: SessionClient[] = [];
const connect = async (a: Actor) => {
  const c = await connectSession(`ws://127.0.0.1:${(server.address() as AddressInfo).port}/rpc`, a, WebSocket as never);
  open.push(c);
  return c;
};
/** In the knowledge base a cell's folder ends in .cell (Qixi Q0578). */
const here = (name?: string, ...p: string[]) => join(kb, "libraries/shared", ...(name ? [`${name}.cell`] : []), ...p);
const changes = (st: SharedLibraryState) => Object.fromEntries(st.offer!.parts.map((p) => [p.name, p.change])) as Record<string, SharedPartChange["change"]>;
const look = () => s.call("libraries.getShared", {});
const take = async (more: { bringBack?: string[] } = {}) => s.call("libraries.getShared", { take: (await look()).state.offer!.commit, ...more });

beforeEach(async () => {
  rmSync(repo, { recursive: true, force: true });
  mkdirSync(repo, { recursive: true });
  cpSync(join(FIX, "parts"), join(repo, "parts"), { recursive: true });
  writeFileSync(join(repo, "README.md"), "the repository's own page\n");
  git("init", "-q");
  git("commit", "-qm", "empty", "--allow-empty");
  publish();
  process.env["QIXI_SHARED_LIBRARY"] = tarball;
  process.env["ZHINU_CONFIG_DIR"] = mkdtempSync(join(tmp, "cfg-"));
  kb = mkdtempSync(join(tmp, "kb-"));
  server = await serveQixi(0, { fixtures: join(FIX, "../kicad") }, { workspace: kb });
  s = await connect(ben);
});
afterEach(() => {
  for (const c of open.splice(0)) c.close();
  server.close();
});
afterAll(() => {
  for (const [k, v] of [["QIXI_SHARED_LIBRARY", saved.src], ["ZHINU_CONFIG_DIR", saved.cfg]] as const) if (v === undefined) delete process.env[k]; else process.env[k] = v;
  rmSync(tmp, { recursive: true, force: true });
});

describe("a person gets the shared parts", () => {
  it("an older library format brought up to date leaves each part as it came, so it still gets updates", async () => {
    // Keys in another order than Qixi writes them, as in most of the public library's datasheets.
    const ds = ["views", "datasheet", "datasheet.jsonl"] as const;
    const text = readFileSync(at(GL, ...ds), "utf8").trimEnd().split("\n").map((l, i) => (i ? JSON.stringify(Object.fromEntries(Object.entries(JSON.parse(l) as object).reverse())) : l)).join("\n") + "\n";
    writeFileSync(at(GL, ...ds), text);
    publish();
    await take();
    expect(readFileSync(here(GL, ...ds), "utf8")).toBe(text);
    edit(join(here(), "README.md"), /^schemaVersion: \d+$/m, "schemaVersion: 9");
    expect(upgradeLibraryFolder(kb, "libraries/shared")).toMatchObject({ from: 9, written: true });
    expect(readFileSync(here(GL, ...ds), "utf8")).toBe(text);
    nextVersion(GL);
    publish();
    expect(changes((await look()).state)[GL]).toBe("changed");
  });

  it("is told what and from where, sees the list with nothing written, then takes it", async () => {
    const before = await s.call("libraries.shared", {});
    expect(before).toMatchObject({ folder: "libraries/shared", source: { url: tarball }, asks: [], busy: false });
    expect(before.installed ?? before.offer).toBeUndefined();

    const r = await look();
    expect(r.status).toBe("look");
    const [part] = r.state.offer!.parts;
    expect(part).toMatchObject({ name: GL, change: "new", notes: [expect.stringMatching(/2 checks fail/)] });
    expect(part!.description).toMatch(/^Made-up [^?]*mW$/); // its first line, as written
    expect(existsSync(here())).toBe(false);
    expect(existsSync(join(kb, SHARED_RECORD))).toBe(false);

    const heard = new Promise<string>((ok) => s.on("libraries", (l) => ok(l.library)));
    const commit = git("rev-parse", "HEAD");
    expect(await s.call("libraries.getShared", { take: commit })).toMatchObject({ status: "taken", text: expect.stringContaining(GL), state: { installed: { commit, by: "Ben", parts: 1 } } });
    expect(await heard).toBe("shared");
    for (const f of readdirSync(at(), { recursive: true, encoding: "utf8" })) if (statSync(at(f)).isFile()) expect(readFileSync(join(here(), f.replace(GL, `${GL}.cell`))).equals(readFileSync(at(f))), f).toBe(true);
    expect(JSON.parse(readFileSync(join(kb, SHARED_RECORD), "utf8"))).toMatchObject({ schemaVersion: 1, source: tarball, commit, parts: { [GL]: { commit } } });
    const cell = (await s.call("libraries.cell", { library: "shared", cell: GL })).cell;
    expect(cell.provenance.verification.level).toBe("unverified");
    // Only parts/ of the repository is taken.
    expect(readdirSync(here()).sort()).toEqual([`${GL}.cell`, "README.md"]);
    expect(await look()).toMatchObject({ status: "current", state: { offer: { takes: 0 } } });
  });

  it("updates: shows what changed, replaces what wasn't edited, removes files the library dropped", async () => {
    const extra = "views/datasheet/data/extra.csv";
    cpSync(at(GL, "views/datasheet/data/curve.csv"), at(GL, extra));
    const sheet = at(GL, "views/datasheet/datasheet.jsonl"), was = readFileSync(sheet, "utf8");
    // A file that no record names is refused, so a table names it.
    writeFileSync(sheet, `${was}{"kind":"table","id":"extra","title":"One more","topic":"marking","data":"data/extra.csv","from":{"source":"s1","page":1}}\n`);
    publish();
    await take();
    expect(existsSync(here(GL, extra))).toBe(true);
    edit(at(GL, "README.md"), "## Known gaps\n", "## Known gaps\n\nA new gap.\n");
    rmSync(at(GL, extra));
    writeFileSync(sheet, was);
    secondPart();
    const commit = publish();
    const r = await look();
    expect(changes(r.state)).toEqual({ [GL]: "changed", [COPY]: "new" });
    expect(r.state.offer!.parts.find((p) => p.name === GL)!.what).toEqual(["its page", "datasheet numbers"]);
    expect(readFileSync(here(GL, "README.md"), "utf8")).not.toContain("A new gap");
    await s.call("libraries.getShared", { take: commit });
    expect(readFileSync(here(GL, "README.md"), "utf8")).toContain("A new gap");
    expect(existsSync(here(GL, extra))).toBe(false);
    expect((await s.call("libraries.cells", { library: "shared" })).cells.map((c) => c.name).sort()).toEqual([COPY, GL].sort());
  });

  it("never replaces a part edited here, by hand or through Qixi, even one edited while the list was open", async () => {
    secondPart();
    publish();
    await take();
    // Through Qixi's own command.
    const { cell } = await s.call("libraries.cell", { library: "shared", cell: COPY });
    await s.call("libraries.putCell", { library: "shared", cell: { ...cell, description: "my words" } });
    const mine = readFileSync(here(COPY, "README.md"));
    for (const p of [GL, COPY]) edit(at(p, "README.md"), "## Known gaps\n", "## Known gaps\n\nA new gap.\n");
    const commit = publish();
    const r = await look();
    expect(changes(r.state)).toEqual({ [GL]: "changed", [COPY]: "yours" });
    expect(r.state.offer!.parts.find((p) => p.name === COPY)!.why).toMatch(/edited here: its page/);
    // By hand, after the list was made.
    writeFileSync(here(GL, "views/symbol/symbol.json"), readFileSync(here(GL, "views/symbol/symbol.json"), "utf8") + " ");
    expect((await s.call("libraries.getShared", { take: commit })).status).toBe("current");
    expect(readFileSync(here(COPY, "README.md")).equals(mine)).toBe(true);
    expect(readFileSync(here(GL, "README.md"), "utf8")).not.toContain("A new gap");
    // A file of the library removed here is an edit too.
    expect(changes((await look()).state)[GL]).toBe("yours");
  });

  it("a deleted part comes back only when asked for; one no longer shared stays; notes and line endings aren't edits", async () => {
    secondPart();
    publish();
    await take();
    rmSync(here(GL), { recursive: true });
    expect(await look()).toMatchObject({ status: "current" });
    expect(changes((await s.call("libraries.shared", {})))).toEqual({ [GL]: "deleted", [COPY]: "same" });
    expect((await take({ bringBack: [GL] })).status).toBe("taken");
    expect(existsSync(here(GL, "README.md"))).toBe(true);

    mkdirSync(here(COPY, "knowledge"));
    writeFileSync(here(COPY, "knowledge/knowledge.jsonl"), "{}\n");
    writeFileSync(here(COPY, "README.md"), readFileSync(here(COPY, "README.md"), "utf8").replaceAll("\n", "\r\n"));
    edit(at(COPY, "README.md"), "## Known gaps\n", "## Known gaps\n\nA new gap.\n");
    rmSync(at(GL), { recursive: true });
    publish();
    expect(changes((await look()).state)).toEqual({ [GL]: "gone", [COPY]: "changed" });
    await take();
    expect(existsSync(here(GL, "README.md")) && existsSync(here(COPY, "knowledge/knowledge.jsonl"))).toBe(true);
    expect(readFileSync(here(COPY, "README.md"), "utf8")).toContain("A new gap");
  });

  it("parts copied in by hand are noted as the library's when the same, else left as yours", async () => {
    secondPart();
    publish();
    mkdirSync(here(), { recursive: true });
    cpSync(at(), here(), { recursive: true }); // as the library has them, without .cell: read as they are
    const mine = join(here(), COPY, "README.md");
    edit(mine, "## Known gaps\n", "## Known gaps\n\nMine.\n");
    const r = await look();
    expect(r.state.offer).toMatchObject({ takes: 1 });
    expect(changes(r.state)).toEqual({ [GL]: "same", [COPY]: "yours" });
    await take();
    expect(readFileSync(mine, "utf8")).toContain("Mine.");
    expect(Object.keys(JSON.parse(readFileSync(join(kb, SHARED_RECORD), "utf8")).parts)).toEqual([GL]);
  });

  it("finishes a take that stopped partway, also when the library has moved on; an edit made since stays", async () => {
    secondPart();
    publish();
    await take();
    const symbol = "views/symbol/symbol.json", page = "README.md";
    const old = { [GL]: readFileSync(here(GL, symbol)), [COPY]: readFileSync(here(COPY, page)) };
    for (const p of [GL, COPY]) {
      edit(at(p, page), "## Known gaps\n", "## Known gaps\n\nA new gap.\n");
      edit(at(p, symbol), /\s*$/, "\n\n");
    }
    const file = join(kb, SHARED_RECORD), before = readFileSync(file, "utf8");
    publish();
    await take();
    // As a power cut leaves it: the record written first, then some of the files.
    const done = JSON.parse(readFileSync(file, "utf8")) as { parts: Record<string, { files: object }> }, half = JSON.parse(before) as { parts: Record<string, { taking?: object }> };
    for (const p of [GL, COPY]) half.parts[p]!.taking = done.parts[p]!.files;
    writeFileSync(file, JSON.stringify(half));
    writeFileSync(here(GL, symbol), old[GL]!);
    writeFileSync(here(COPY, page), `${old[COPY]!.toString()}\nMine.\n`);
    // Then the library changes again.
    for (const p of [GL, COPY]) edit(at(p, page), "A new gap.", "Another gap.");
    publish();
    expect(changes((await look()).state)).toEqual({ [GL]: "changed", [COPY]: "yours" });
    await take();
    expect(readFileSync(here(GL, page), "utf8")).toContain("Another gap.");
    expect(readFileSync(here(COPY, page), "utf8")).toContain("Mine.");
    expect(changes((await look()).state)[GL]).toBe("same");

    // A new part, cut off after its first file.
    rmSync(here(GL), { recursive: true });
    mkdirSync(here(GL));
    cpSync(at(GL, page), here(GL, page));
    const rec = JSON.parse(readFileSync(file, "utf8")) as { parts: Record<string, { files: object; taking?: object }> };
    rec.parts[GL] = { ...rec.parts[GL]!, files: {}, taking: rec.parts[GL]!.files };
    writeFileSync(file, JSON.stringify(rec));
    expect(changes((await look()).state)[GL]).toBe("changed");
    await take();
    expect(readFileSync(here(GL, symbol)).equals(readFileSync(at(GL, symbol)))).toBe(true);
    const parts = (JSON.parse(readFileSync(file, "utf8")) as { parts: Record<string, { taking?: object }> }).parts;
    expect(parts[GL]!.taking).toBeUndefined();
  });

  it.skipIf(process.platform === "win32" || process.getuid?.() === 0)("bringing a deleted part back, stopped partway, is finished too", async () => {
    await take();
    rmSync(here(GL), { recursive: true });
    chmodSync(here(), 0o555);
    await expect(take({ bringBack: [GL] })).rejects.toThrow();
    chmodSync(here(), 0o755);
    // As if the first file had been written before it stopped.
    mkdirSync(here(GL));
    cpSync(at(GL, "README.md"), here(GL, "README.md"));
    expect(changes((await look()).state)[GL]).toBe("changed");
  });

  it.skipIf(process.platform === "win32" || process.getuid?.() === 0)("a first take whose write fails is finished by the next one", async () => {
    mkdirSync(here(), { recursive: true });
    chmodSync(here(), 0o555);
    await expect(take()).rejects.toThrow();
    chmodSync(here(), 0o755);
    expect(readFileSync(join(kb, SHARED_RECORD), "utf8")).toContain("taking");
    expect(await take()).toMatchObject({ status: "taken" });
    expect(readFileSync(join(kb, SHARED_RECORD), "utf8")).not.toContain("taking");
    expect(existsSync(here(GL, "README.md"))).toBe(true);
  });

  it("writes only inside its folder: a link or another library there is refused", async () => {
    const out = mkdtempSync(join(tmp, "out-"));
    mkdirSync(join(kb, "libraries"), { recursive: true });
    symlinkSync(out, here(), "junction");
    await expect(look()).rejects.toThrow(/isn't a folder inside/);
    rmSync(here(), { recursive: true });
    mkdirSync(here());
    writeFileSync(join(here(), "README.md"), "---\nformat: zhinu-library\nkind: library\nname: other\n---\n");
    await expect(look()).rejects.toThrow(/already holds something else/);
    rmSync(here(), { recursive: true });
    await take();
    rmSync(here(GL, "views/symbol"), { recursive: true });
    symlinkSync(out, here(GL, "views/symbol"), "junction");
    edit(at(GL, "views/symbol/symbol.json"), /\s*$/, "\n\n");
    publish();
    expect(changes((await look()).state)[GL]).toBe("yours");
    expect(readdirSync(out)).toEqual([]);
  });
});

describe("a link above the folder", () => {
  it.skipIf(process.platform === "win32")("libraries/ itself leading elsewhere is refused before anything is written", async () => {
    const away = mkdtempSync(join(tmp, "away-"));
    rmSync(join(kb, "libraries"), { recursive: true, force: true });
    symlinkSync(away, join(kb, "libraries"));
    await expect(look()).rejects.toThrow(/libraries isn't a folder inside the knowledge base/);
    expect(readdirSync(away)).toEqual([]);
  });
});

describe("an agent only asks", () => {
  const asked = async () => {
    for (let i = 0; i < 200; i++) {
      const st = await s.call("libraries.shared", {});
      if (st.asks.length) return st;
      await new Promise((r) => setTimeout(r, 10));
    }
    throw new Error("no request came");
  };

  it("and gets the answer when its person took the parts", async () => {
    const a = await connect(bot);
    const got = a.call("libraries.getShared", { why: "a light sensor" });
    const st = await asked();
    expect(st.asks[0]).toMatchObject({ by: { model: "test-model" }, why: "a light sensor" });
    expect(st.offer).toBeUndefined(); // nothing was downloaded for it
    await expect(a.call("libraries.getShared", { take: git("rev-parse", "HEAD") })).rejects.toThrow(/Only a person/);
    await expect(a.call("libraries.declineShared", {})).rejects.toThrow(/Only a person/);
    await take();
    expect(await got).toMatchObject({ status: "taken" });
    expect((await s.call("libraries.shared", {})).asks).toEqual([]);
    expect(JSON.parse(readFileSync(join(kb, SHARED_RECORD), "utf8"))).toMatchObject({ by: "Ben", askedBy: [expect.stringContaining("test-model")] });
  });

  it("and is told when the person says no", async () => {
    const a = await connect(bot);
    const got = expect(a.call("libraries.getShared", {})).rejects.toThrow(/said no/);
    await s.call("libraries.declineShared", { ask: (await asked()).asks[0]!.id });
    await got;
    expect(existsSync(here())).toBe(false);
  });
});

describe("what is refused, before anything runs or is written", () => {
  it("a bad part is left out and named; the good ones can be taken", async () => {
    secondPart();
    edit(at(GL, "views/models/fitted/fitted.lib"), ".ends LDREX1", "*#shell echo hello\n.ends LDREX1");
    publish();
    const r = await look();
    expect(changes(r.state)).toEqual({ [GL]: "refused", [COPY]: "new" });
    expect(r.state.offer!.parts.find((p) => p.name === GL)!.why).toMatch(/fitted\.lib: .*command/);
    await take({ bringBack: [GL] });
    expect(readdirSync(here()).sort()).toEqual([`${COPY}.cell`, "README.md"]);
  });

  it("a bad update leaves the part that is here alone", async () => {
    await take();
    const was = readFileSync(here(GL, "views/models/fitted/fitted.lib"));
    edit(at(GL, "views/models/fitted/fitted.lib"), ".ends LDREX1", ".include /etc/passwd\n.ends LDREX1");
    publish();
    expect(changes((await look()).state)).toEqual({ [GL]: "refused" });
    await s.call("libraries.getShared", { take: git("rev-parse", "HEAD") });
    expect(readFileSync(here(GL, "views/models/fitted/fitted.lib")).equals(was)).toBe(true);
  });

  it("a link in a part, or in place of the whole folder", async () => {
    symlinkSync("/etc/passwd", at(GL, "views/datasheet/data/x.csv"));
    publish();
    expect(changes((await look()).state)).toEqual({ [GL]: "refused" });
    rmSync(at(), { recursive: true });
    symlinkSync("/etc", at());
    publish();
    await expect(look()).rejects.toThrow(/parts isn't a folder/);
    expect(existsSync(here())).toBe(false);
  });
});

/** A .tar by hand, for what git won't write. */
function tar(items: { path: string; body?: Uint8Array; type?: string; mode?: number; size?: number }[], commit = "a".repeat(40)): Uint8Array {
  const block = (path: string, body: Uint8Array, type: string, mode: number, size = body.length) => {
    const h = Buffer.alloc(512);
    h.write(path, 0);
    h.write(`${mode.toString(8).padStart(7, "0")}\0`, 100);
    h.write(`${size.toString(8).padStart(11, "0")}\0`, 124);
    h.write("        ", 148);
    h.write(type, 156);
    h.write("ustar\0" + "00", 257);
    h.write(`${[...h].reduce((a, b) => a + b, 0).toString(8).padStart(6, "0")}\0 `, 148);
    return Buffer.concat([h, body, Buffer.alloc((512 - (body.length % 512)) % 512)]);
  };
  const enc = new TextEncoder(), rec = ` comment=${commit}\n`;
  const out = commit ? [block("pax_global_header", enc.encode(`${rec.length + 2}${rec}`), "g", 0o644)] : [];
  for (const i of items) {
    if (Buffer.byteLength(i.path) > 100) out.push(block("long", enc.encode(`${i.path}\0`), "L", 0o644));
    out.push(block(i.path.slice(0, 100), i.body ?? new Uint8Array(), i.type ?? "0", i.mode ?? 0o644, i.size));
  }
  return gzipSync(Buffer.concat([...out, Buffer.alloc(1024)]));
}

describe("the download, read as data", () => {
  const good: LibraryEntry[] = readdirSync(join(FIX, "parts"), { recursive: true, encoding: "utf8" }).map((f) => {
    const st = statSync(join(FIX, "parts", f));
    return { path: f.replaceAll("\\", "/"), type: st.isDirectory() ? "dir" : "file", size: st.size, read: () => readFileSync(join(FIX, "parts", f)) };
  });
  const items = (l: LibraryEntry[]) => [{ path: "q/parts/", type: "5" }, ...l.map((e) => ({ path: `q/parts/${e.path}`, ...(e.type === "dir" ? { type: "5" } : e.type === "file" ? { body: e.read() } : { type: "2" }), mode: e.executable ? 0o755 : 0o644, ...(e.type === "file" && e.size !== e.read().length ? { size: e.size } : {}) }))];
  const digest = (l: LibraryEntry[]) => digestLibrary(tar(items(l)));

  it("a good one is read", () => {
    expect(digest(good)).toMatchObject({ commit: "a".repeat(40), refused: [], parts: { [GL]: {} } });
  });

  it("every planted bad part is refused through the whole path", async () => {
    const { BAD_SAMPLES } = (await import(join(FIX, "bad-samples.mjs"))) as { BAD_SAMPLES: [string, string, (l: LibraryEntry[]) => LibraryEntry[]][] };
    expect(BAD_SAMPLES.length).toBeGreaterThan(50);
    const through: string[] = [];
    // What is released is taken with a note when only its words are at fault: a newer list may have them (Q0579, Q0583).
    // The library's own check refuses these before a release. Here a table's heads and counts and a limit's spelling are noted.
    const wording = new Set(["word", "unit", "class", "category"]), notes = ["a page nothing is said about", "a source without its number of pages", "an older datasheet format"];
    const noted = new Set([
      "a table that doesn't say what stands over its rows", "a column's condition that its rows don't have", "a row with another condition than its column", "words above a group that its rows don't have",
      "a drawing without a count", "a dimension fewer than on the page", "a limit in words", "a limit as the page writes a product", "a formula without its unit",
      "what doesn't fit, in no line of the inventory", "a main value of its class that is missing",
      "pins in words", "measured against something that is no pin", "a formula with a name nothing has", "a maximum for a time in words", "a maximum as a sentence",
      "results that Qixi can't read", // one field short: judged again when read (sim-models.ts readModelDoc)
    ]);
    const before = digest(good).parts[GL]!.notes.length, unsaid: string[] = [];
    for (const [name, rule, change] of BAD_SAMPLES) {
      try {
        const r = digest(change(good));
        if (!r.refused.length && noted.has(name)) {
          noted.delete(name);
          if (r.parts[GL]!.notes.length <= before) unsaid.push(name);
        } else if (!r.refused.length && !wording.has(rule) && !notes.includes(name)) through.push(name);
      } catch {
        // refused whole
      }
    }
    expect(through).toEqual([]);
    expect(unsaid).toEqual([]);
    expect([...noted]).toEqual([]); // each of them was met
  });

  it("paths out of the folder, duplicates, damage and size are refused whole", () => {
    const bad = (more: Parameters<typeof tar>[0], commit?: string) => () => digestLibrary(tar([...items(good), ...more], commit));
    const x = new Uint8Array(1);
    expect(bad([{ path: "q/parts/../../evil", body: x }])).toThrow(/leaves the folder/);
    expect(bad([{ path: "q/parts//etc/evil", body: x }])).toThrow(/leaves the folder/);
    expect(bad([{ path: "/parts/evil", body: x }])).toThrow(/top folder/);
    expect(bad([{ path: `q/parts/${GL}/README.md`, body: x }])).toThrow(/twice/);
    expect(bad([], "")).toThrow(/which commit/);
    expect(() => unpackLibrary(new Uint8Array([1, 2, 3]))).toThrow(/tar\.gz/);
    expect(() => unpackLibrary(gzipSync(Buffer.alloc(1000, 65)))).toThrow(/damaged|early/);
    expect(() => unpackLibrary(new Uint8Array(MAX_DOWNLOAD + 1))).toThrow(/over 32 MB/);
    // A small file that unpacks to a huge one stops at the bound.
    expect(() => unpackLibrary(gzipSync(Buffer.alloc(MAX_UNPACKED + 512)))).toThrow(/200 MB unpacked/);
  });
});

describe("the download itself", () => {
  let web: Server | undefined;
  const serve = async (h: Parameters<typeof createServer>[1]) => {
    web = createServer(h as never);
    await new Promise<void>((ok) => web!.listen(0, "127.0.0.1", ok));
    return `http://127.0.0.1:${(web.address() as AddressInfo).port}/library.tar.gz`;
  };
  afterEach(() => void (web?.closeAllConnections(), web?.close(), (web = undefined)));

  it("is one request that says nothing about the person or the knowledge base", async () => {
    const seen: { url?: string; headers: string }[] = [];
    process.env["QIXI_SHARED_LIBRARY"] = await serve((q, r) => (seen.push({ url: q.url!, headers: JSON.stringify(q.headers) }), r.end(readFileSync(tarball))));
    await s.call("libraries.shared", {});
    expect(seen).toEqual([]);
    await take();
    expect(seen).toHaveLength(1);
    expect(seen[0]!.url).toBe("/library.tar.gz");
    expect(seen[0]!.headers).not.toMatch(/Ben|cookie|authorization/i);
    expect(seen[0]!.headers).not.toContain(kb);
  });

  it("offline, gone, moved elsewhere or too big: said plainly, and what is here stays", async () => {
    await take();
    const url = await serve((_q, r) => r.end());
    web!.close();
    web!.closeAllConnections();
    process.env["QIXI_SHARED_LIBRARY"] = url;
    await expect(look()).rejects.toThrow(/Are you online\? Everything else in Qixi works without it/);
    process.env["QIXI_SHARED_LIBRARY"] = await serve((_q, r) => (r.writeHead(404), r.end()));
    await expect(look()).rejects.toThrow(/404/);
    let elsewhere = 0;
    process.env["QIXI_SHARED_LIBRARY"] = await serve((q, r) => (q.url === "/library.tar.gz" ? r.writeHead(302, { location: "/other" }) : elsewhere++, r.end()));
    await expect(look()).rejects.toThrow(/Couldn't get/);
    expect(elsewhere).toBe(0);
    process.env["QIXI_SHARED_LIBRARY"] = await serve((_q, r) => {
      const more = () => {
        while (r.write(Buffer.alloc(1 << 20)));
        r.once("drain", more);
      };
      more();
    });
    await expect(look()).rejects.toThrow(/over 32 MB/);
    expect((await s.call("libraries.shared", {})).busy).toBe(false);
    expect((await s.call("libraries.cells", { library: "shared" })).cells).toHaveLength(1);
  });

  it("the cache rule: one checked download in memory, dropped when taken, declined, replaced, late or closed", async () => {
    const lib = (offerMs?: number) => new SharedLibrary({ kb: () => kb, now: () => new Date().toISOString(), changed: () => {}, state: () => {} }, offerMs ? { offerMs } : {});
    const size = statSync(tarball).size;
    const a = lib();
    await a.get({}, ben);
    await a.get({}, ben);
    expect(a.held).toBe(size);
    expect(size).toBeLessThanOrEqual(MAX_DOWNLOAD);
    a.decline({}, ben);
    expect(a.held).toBe(0);
    await a.get({}, ben);
    await a.get({ take: git("rev-parse", "HEAD") }, ben);
    expect(a.held).toBe(0);
    await expect(a.get({ take: git("rev-parse", "HEAD") }, ben)).rejects.toThrow(/list is gone/);
    await a.get({}, ben);
    a.close();
    expect(a.held).toBe(0);
    const late = lib(50);
    await late.get({}, ben);
    await new Promise((r) => setTimeout(r, 200));
    expect(late.held).toBe(0);
    late.close();
  });

  it("a check that takes too long is stopped, in words", async () => {
    await expect(worker({ gz: new Uint8Array(readFileSync(tarball)) }, undefined, 1)).rejects.toThrow(/took too long.*Nothing was taken/);
  });

  it("the worker's failure is an answer, not a crash", async () => {
    await expect(worker({ gz: new Uint8Array([1]) })).rejects.toThrow(/tar\.gz/);
  });
});
