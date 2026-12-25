/**
 * Where KiCad's libraries are read from, and the script that gets the shipped copy (batch 43 a1, D0523). Made-up
 * libraries in temp folders and a server on this machine: no KiCad and no network needed.
 */
import { spawn, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { kicadLibraryFolder, shippedKicadLibraries } from "./kicad-libraries.ts";
import { SymbolLibraries } from "./library.ts";
import { KICAD_STOCK_SYMBOL_LIBRARIES } from "./kicad-library-names.ts";

const REPO = resolve(import.meta.dirname, "../../..");
const tmp = mkdtempSync(join(tmpdir(), "zhinu-kicad-libs-"));
afterAll(() => rmSync(tmp, { recursive: true, force: true }));
const folder = (...p: string[]) => {
  const d = join(tmp, ...p);
  mkdirSync(d, { recursive: true });
  return d;
};

/** One made-up library, so the folder counts. */
const fill = (root: string, kind: "symbols" | "footprints") => {
  mkdirSync(join(root, kind, ...(kind === "footprints" ? ["Tiny.pretty"] : [])), { recursive: true });
  if (kind === "symbols") writeFileSync(join(root, kind, "Tiny.kicad_sym"), "(kicad_symbol_lib)\n");
};

describe("which KiCad libraries Qixi reads", () => {
  const own = join(tmp, "own"), kicad = join(tmp, "kicad"), partly = join(tmp, "partly");
  beforeAll(() => {
    for (const r of [own, kicad]) for (const k of ["symbols", "footprints"] as const) fill(r, k);
    fill(partly, "symbols");
  });
  const env = { QIXI_KICAD_LIBRARIES: own };

  it("a KiCad on the computer wins over the shipped copy", () => {
    expect(kicadLibraryFolder("symbols", env, [kicad])).toEqual({ dir: join(kicad, "symbols"), from: "installed" });
    expect(kicadLibraryFolder("footprints", env, [kicad])).toEqual({ dir: join(kicad, "footprints"), from: "installed" });
  });
  it("without KiCad, the shipped copy; each kind on its own", () => {
    expect(kicadLibraryFolder("symbols", env, [])).toEqual({ dir: join(own, "symbols"), from: "shipped" });
    expect(kicadLibraryFolder("symbols", env, [partly])?.from).toBe("installed");
    expect(kicadLibraryFolder("footprints", env, [partly])).toEqual({ dir: join(own, "footprints"), from: "shipped" });
  });
  it("a folder named in KiCad's variable is the only one looked at, even when it's missing", () => {
    expect(kicadLibraryFolder("symbols", { ...env, KICAD9_SYMBOL_DIR: partly }, [kicad])).toEqual({ dir: partly, from: "named" });
    expect(kicadLibraryFolder("footprints", { ...env, KICAD_FOOTPRINT_DIR: join(tmp, "gone") }, [kicad])).toBeUndefined();
  });
  it("an empty KiCad folder, left behind when KiCad was removed, doesn't hide the shipped copy; an emptied copy is none", () => {
    const left = join(tmp, "left");
    folder("left", "symbols");
    folder("left", "footprints");
    expect(kicadLibraryFolder("symbols", env, [left])).toEqual({ dir: join(own, "symbols"), from: "shipped" });
    expect(kicadLibraryFolder("footprints", env, [left])?.from).toBe("shipped");
    expect(kicadLibraryFolder("symbols", { QIXI_KICAD_LIBRARIES: left }, [])).toBeUndefined();
  });
  it("a damaged copy says so, and what to do", () => {
    const hurt = join(tmp, "hurt"), dir = join(hurt, "symbols");
    fill(hurt, "symbols");
    writeFileSync(join(dir, "Device.kicad_sym"), `(kicad_symbol_lib\n\t(symbol "R"\n\t\t(property "Reference" "R"`); // cut short
    mkdirSync(join(dir, "Timer.kicad_sym")); // there, but it can't be read
    const libs = new SymbolLibraries(dir);
    expect(libs.available).toBe(true);
    expect(libs.search("R").length).toBeGreaterThan(0); // the search still works
    expect(() => libs.get("Device:R")).toThrow(/Device is damaged at R/);
    expect(() => libs.get("Timer:NE555D")).toThrow(/Timer can't be read/);
    expect(() => new SymbolLibraries(join(tmp, "gone")).get("Device:R")).toThrow(/aren't here.*run Setup again/);
    // Whether it is Qixi's own copy is asked of the same rule as everywhere; on a computer with KiCad that one is used.
    vi.spyOn(SymbolLibraries.prototype, "shipped", "get").mockReturnValue(true);
    try {
      expect(() => libs.get("Device:R")).toThrow(/Run Qixi Setup again/);
      expect(() => libs.get("Power_Management:X")).toThrow(/missing from Qixi's copy.*Run Qixi Setup again/);
      expect(() => libs.get("My_Own:X")).toThrow(/^No library My_Own$/);
    } finally {
      vi.restoreAllMocks();
    }
  });
  it("none at all: undefined, not a guess", () => {
    expect(kicadLibraryFolder("symbols", { QIXI_KICAD_LIBRARIES: "none" }, [])).toBeUndefined();
    expect(shippedKicadLibraries({ QIXI_KICAD_LIBRARIES: join(tmp, "gone") })).toBeUndefined();
  });
});

describe("scripts/fetch-kicad-libraries.mjs", () => {
  const sha = (b: Buffer | string) => createHash("sha256").update(b).digest("hex");
  const served = new Map<string, Buffer>();
  let http: Server, base = "", asked = 0;
  beforeAll(async () => {
    http = createServer((q, r) => {
      asked++;
      const b = served.get(q.url!);
      r.statusCode = b ? 200 : 404;
      r.end(b);
    });
    await new Promise<void>((r) => http.listen(0, "127.0.0.1", r));
    base = `http://127.0.0.1:${(http.address() as AddressInfo).port}`;
  });
  afterAll(() => http.close());

  /** A pin for two small archives of made-up libraries, served here. */
  function pin(version: string, files: Record<"symbols" | "footprints", Record<string, string>>) {
    const lines: string[] = [];
    const archives = (["symbols", "footprints"] as const).map((name) => {
      const top = `kicad-${name}-${version}`, dir = mkdtempSync(join(tmp, "src-"));
      for (const [f, text] of Object.entries(files[name])) {
        mkdirSync(join(dir, top, f, ".."), { recursive: true });
        writeFileSync(join(dir, top, f), text);
        if (!f.startsWith(".git") && !f.startsWith("CMake")) lines.push(`${name}/${f}\0${sha(text)}`);
      }
      expect(spawnSync("tar", ["-czf", "a.tar.gz", top], { cwd: dir }).status).toBe(0);
      const body = readFileSync(join(dir, "a.tar.gz"));
      served.set(`/${top}.tar.gz`, body);
      return { name, repository: "made up", commit: "0", url: `${base}/${top}.tar.gz`, bytes: body.length, sha256: sha(body) };
    });
    const sorted = lines.map((l) => l.split("\0") as [string, string]).sort((a, b) => (a[0] < b[0] ? -1 : 1));
    const p = { version, licence: "made up", archives, content: { files: sorted.length, bytes: 0, sha256: sha(sorted.map(([f, h]) => `${h}  ${f}\n`).join("")) } };
    const file = join(tmp, `pin-${version}.json`);
    writeFileSync(file, JSON.stringify(p));
    return { file, p };
  }
  // Not spawnSync: the server above answers from this same process.
  const run = (...args: string[]) => new Promise<{ code: number | null; text: string }>((done) => {
    const c = spawn(process.execPath, [join(REPO, "scripts/fetch-kicad-libraries.mjs"), ...args]);
    let text = "";
    for (const s of [c.stdout, c.stderr]) s.on("data", (d) => (text += d));
    c.on("close", (code) => done({ code, text }));
  });
  const small = (word: string) => ({
    symbols: { "LICENSE.md": "terms\n", "Tiny.kicad_sym": `(${word})\n`, "CMakeLists.txt": "x", ".gitignore": "x" },
    footprints: { "LICENSE.md": "terms\n", "Tiny.pretty/A.kicad_mod": `(${word})\n` },
  });

  it("downloads once, lays the files out unchanged without the build files, and keeps only the pinned archives", async () => {
    const out = join(tmp, "out/libs"), cache = join(tmp, "cache");
    const a = pin("1.0.0", small("one"));
    const r = await run("--pin", a.file, "--out", out, "--cache", cache);
    expect(r.text).toContain("4 files");
    expect(r.code).toBe(0);
    expect(readdirSync(out).sort()).toEqual(["SOURCE.txt", "footprints", "symbols"]);
    expect(readdirSync(join(out, "symbols")).sort()).toEqual(["LICENSE.md", "Tiny.kicad_sym"]);
    expect(readFileSync(join(out, "footprints/Tiny.pretty/A.kicad_mod"), "utf8")).toBe("(one)\n");
    expect(readFileSync(join(out, "SOURCE.txt"), "utf8")).toContain(a.p.archives[0]!.sha256);
    expect((await run("--pin", a.file, "--check", out)).code).toBe(0);
    // Again, and into another folder: nothing is downloaded.
    const before = asked;
    expect((await run("--pin", a.file, "--out", out, "--cache", cache)).text).toContain("already in");
    expect((await run("--pin", a.file, "--out", join(tmp, "out/two"), "--cache", cache, "--offline")).code).toBe(0);
    expect(asked).toBe(before);
    // The next version replaces the copy, and the cache stays at one version's two archives (its bound); other files are left.
    writeFileSync(join(cache, "note.txt"), "someone's");
    const b = pin("1.0.1", small("two"));
    expect((await run("--pin", b.file, "--out", out, "--cache", cache)).code).toBe(0);
    expect(readFileSync(join(out, "symbols/Tiny.kicad_sym"), "utf8")).toBe("(two)\n");
    expect(readdirSync(cache).sort()).toEqual(["kicad-footprints-1.0.1.tar.gz", "kicad-symbols-1.0.1.tar.gz", "note.txt"]);
    expect((await run("--pin", a.file, "--check", out)).code).toBe(1);
    // The cache is safe to delete.
    rmSync(cache, { recursive: true });
    expect((await run("--pin", b.file, "--out", join(tmp, "out/three"), "--cache", cache)).code).toBe(0);
  });

  it("the same files packed into other bytes are taken with a warning; other files are refused and nothing is written", async () => {
    const a = pin("2.0.0", small("one"));
    a.p.archives[0]!.sha256 = "0".repeat(64);
    writeFileSync(a.file, JSON.stringify(a.p));
    const ok = await run("--pin", a.file, "--out", join(tmp, "out/repacked"), "--cache", join(tmp, "cache2"));
    expect(ok.code).toBe(0);
    expect(ok.text).toContain("not the pinned");
    const b = pin("3.0.0", small("one"));
    pin("3.0.0", small("changed")); // the address now serves something else; b's pin file is written back below
    writeFileSync(b.file, JSON.stringify(b.p));
    const bad = await run("--pin", b.file, "--out", join(tmp, "out/bad"), "--cache", join(tmp, "cache3"));
    expect(bad.code).toBe(1);
    expect(bad.text).toContain("Nothing was written");
    expect(existsSync(join(tmp, "out/bad"))).toBe(false);
    expect(readdirSync(join(tmp, "cache3"))).toEqual([]); // not kept, so the next run asks again
    expect(readdirSync(join(tmp, "out")).filter((n) => n.startsWith(".kicad-"))).toEqual([]);
  });

  it("an archive the host refuses is fetched with git at the pinned commit, and still checked", async () => {
    const a = pin("4.0.0", small("one"));
    for (const x of a.p.archives) {
      const repo = join(tmp, `git-${x.name}`), dir = `${repo}.git`;
      mkdirSync(dir);
      expect(spawnSync("tar", ["-xzf", "-", "--strip-components=1"], { cwd: dir, input: served.get(new URL(x.url).pathname) }).status).toBe(0);
      const git = (...args: string[]) => spawnSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.com", "-c", "commit.gpgsign=false", "-c", "core.autocrlf=false", ...args], { cwd: dir, encoding: "utf8" }).stdout.trim();
      git("init", "-q");
      writeFileSync(join(dir, ".gitattributes"), "* text=auto\n"); // as KiCad's: git on Windows would write CRLF
      git("add", "-f", ".");
      git("commit", "-qm", "one");
      Object.assign(x, { repository: repo, commit: git("rev-parse", "HEAD"), url: `${base}/refused/${x.name}.tar.gz` });
    }
    writeFileSync(a.file, JSON.stringify(a.p));
    for (const [k, v] of [["GIT_CONFIG_COUNT", "1"], ["GIT_CONFIG_KEY_0", "core.eol"], ["GIT_CONFIG_VALUE_0", "crlf"]] as const) vi.stubEnv(k, v); // Windows' way
    // Started from a git hook: the repository being worked in stays as it is.
    const mine = join(tmp, "worked-in");
    mkdirSync(mine);
    spawnSync("git", ["init", "-q"], { cwd: mine });
    writeFileSync(join(mine, "LICENSE.md"), "mine");
    vi.stubEnv("GIT_DIR", join(mine, ".git"));
    vi.stubEnv("GIT_WORK_TREE", mine);
    const ok = await run("--pin", a.file, "--out", join(tmp, "out/by-git"), "--cache", join(tmp, "cache4"));
    expect(ok.text).toContain("HTTP 404; trying git");
    expect(ok.code).toBe(0);
    expect(readdirSync(mine).sort()).toEqual([".git", "LICENSE.md"]);
    expect(readFileSync(join(mine, "LICENSE.md"), "utf8")).toBe("mine");
    expect(existsSync(join(mine, ".git/FETCH_HEAD"))).toBe(false);
    expect(readdirSync(join(tmp, "out/by-git/symbols")).sort()).toEqual(["LICENSE.md", "Tiny.kicad_sym"]);
    a.p.content.sha256 = "0".repeat(64);
    writeFileSync(a.file, JSON.stringify(a.p));
    const other = await run("--pin", a.file, "--out", join(tmp, "out/by-git-wrong"), "--cache", join(tmp, "cache4"));
    expect(other.code).toBe(1);
    expect(existsSync(join(tmp, "out/by-git-wrong"))).toBe(false);
    vi.unstubAllEnvs();
  });

  it("never replaces a folder it didn't make", async () => {
    const a = pin("4.0.0", small("one"));
    const mine = folder("mine");
    writeFileSync(join(mine, "work.txt"), "mine");
    expect((await run("--pin", a.file, "--out", mine, "--cache", join(tmp, "cache4"))).code).toBe(1);
    expect(readdirSync(mine)).toEqual(["work.txt"]);
  });
});

// The real pinned copy, where it has been fetched (vendor/kicad-libraries, or the packaged app's).
const real = shippedKicadLibraries({});
describe.skipIf(!real)("the shipped copy itself", () => {
  it("holds the stock symbol libraries the drawing check knows, and KiCad's licence with its exception in each folder", () => {
    const names = readdirSync(join(real!, "symbols")).filter((f) => f.endsWith(".kicad_sym")).map((f) => f.slice(0, -".kicad_sym".length));
    expect(new Set(names)).toEqual(new Set(KICAD_STOCK_SYMBOL_LIBRARIES));
    for (const k of ["symbols", "footprints"]) expect(readFileSync(join(real!, k, "LICENSE.md"), "utf8")).toBe(readFileSync(join(REPO, "licenses/KiCad-libraries-LICENSE.md"), "utf8"));
  });
});
