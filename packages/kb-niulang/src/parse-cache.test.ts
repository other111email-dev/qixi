/**
 * loadNiulang's parse cache (batch 37 s1): a file's parse is reused only while its stamp is the same, never in the
 * racy window, and what it keeps can't be changed by a caller.
 */
import { mkdirSync, mkdtempSync, renameSync, rmSync, statSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setRacyWindowMs } from "@zhinu/kb-host";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { forgetParseCache, loadNiulang, parseCacheStats } from "./kb.ts";

const readme = (title: string) => `---\nid: pc-part\nkind: cell\nschemaVersion: 3\ntitle: ${title}\n---\n\n# ${title}\n`;
const old = new Date("2025-01-02T03:04:05.000Z");
const racyDefault = setRacyWindowMs(2000);
setRacyWindowMs(racyDefault);
let root: string;

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "niulang-parse-cache-"));
  mkdirSync(join(root, "projects/p/pc-part"), { recursive: true });
  forgetParseCache();
});
afterEach(() => {
  setRacyWindowMs(racyDefault);
  forgetParseCache();
  rmSync(root, { recursive: true, force: true });
});

const at = (rel: string) => join(root, "projects/p/pc-part", rel);
const title = () => loadNiulang(root).items.get("pc-part")?.value.title;
/**
 * Wait until the kernel's file clock (coarse: a few ms) has moved past a file's ctime, so the next write changes it.
 * With the racy window off (as these tests set it) two writes in one tick have the same stamp: the 2 s racy window
 * is what covers that case in use (the "racy window" test below), so a test that means "the ctime moved" must make it.
 */
const nextCtimeTick = (path: string) => {
  const was = statSync(path).ctimeMs;
  const probe = join(root, ".tick");
  for (let i = 0; i < 10_000; i++) {
    writeFileSync(probe, "");
    if (statSync(probe).ctimeMs > was) return;
  }
  throw new Error("the file clock didn't move");
};
const stats = () => {
  const s = { ...parseCacheStats };
  parseCacheStats.hits = 0;
  parseCacheStats.misses = 0;
  return s;
};

describe("loadNiulang's parse cache (batch 37 s1)", () => {
  it("parses an unchanged file once, and again after any change", () => {
    setRacyWindowMs(0);
    writeFileSync(at("README.md"), readme("Part one"));
    expect(title()).toBe("Part one");
    stats();
    expect(title()).toBe("Part one");
    expect(stats()).toMatchObject({ misses: 0 });
    writeFileSync(at("README.md"), readme("Part three"));
    expect(title()).toBe("Part three");
  });

  it("never reads a stale parse: same size and mtime set back (the ctime moved)", () => {
    setRacyWindowMs(0);
    writeFileSync(at("README.md"), readme("Part one"));
    utimesSync(at("README.md"), old, old);
    expect(title()).toBe("Part one");
    nextCtimeTick(at("README.md"));
    writeFileSync(at("README.md"), readme("Part two"));
    utimesSync(at("README.md"), old, old);
    expect(title()).toBe("Part two");
  });

  it("never reads a stale parse: replaced by rename with the same size and mtime (a new inode)", () => {
    setRacyWindowMs(0);
    writeFileSync(at("README.md"), readme("Part one"));
    utimesSync(at("README.md"), old, old);
    expect(title()).toBe("Part one");
    writeFileSync(at("README.tmp"), readme("Part two"));
    utimesSync(at("README.tmp"), old, old);
    renameSync(at("README.tmp"), at("README.md"));
    expect(title()).toBe("Part two");
  });

  it("never keeps a file in the racy window (a same-size edit in one clock tick)", () => {
    writeFileSync(at("README.md"), readme("Part one")); // just written: racy
    expect(title()).toBe("Part one");
    writeFileSync(at("README.md"), readme("Part two"));
    stats();
    expect(title()).toBe("Part two");
    expect(stats().hits).toBe(0);
  });

  it("a file that went away is forgotten; a broken file is reported every time", () => {
    setRacyWindowMs(0);
    writeFileSync(at("README.md"), readme("Part one"));
    writeFileSync(at("refs.json"), "{ not json");
    expect(loadNiulang(root).problems.join("\n")).toMatch(/refs\.json/);
    expect(loadNiulang(root).problems.join("\n")).toMatch(/refs\.json/);
    rmSync(join(root, "projects/p/pc-part"), { recursive: true });
    expect(title()).toBeUndefined();
  });

  it("what it keeps is frozen: a caller can't change the next load's answer", () => {
    setRacyWindowMs(0);
    writeFileSync(at("refs.json"), JSON.stringify({ r1: { kind: "named-ref", id: "r1", name: "Hole 1", body: "b1", aliases: [], faces: [], geometry: { type: "point", at: [0, 0, 0] } } }));
    writeFileSync(at("README.md"), readme("Part one"));
    const first = loadNiulang(root);
    const second = loadNiulang(root);
    expect(second.refs.get("r1")?.value.name).toBe(first.refs.get("r1")?.value.name);
    expect(second.items).not.toBe(first.items);
  });
});
