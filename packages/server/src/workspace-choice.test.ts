import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { listFiles, rememberKb, kbChoice } from "./workspace.ts";

// The first-run folder choice (D0459): an existing folder is offered and used where it is; a new one is ~/Documents/Qixi.
let saved: string | undefined;
let savedOld: string | undefined;
beforeEach(() => {
  saved = process.env.ZHINU_KB;
  savedOld = process.env.ZHINU_WORKSPACE;
  delete process.env.ZHINU_KB;
  delete process.env.ZHINU_WORKSPACE;
});
afterEach(() => {
  if (saved === undefined) delete process.env.ZHINU_KB;
  else process.env.ZHINU_KB = saved;
  if (savedOld === undefined) delete process.env.ZHINU_WORKSPACE;
  else process.env.ZHINU_WORKSPACE = savedOld;
});

it("a new person: nothing chosen, the new folder is Documents/Qixi", () => {
  const home = mkdtempSync(join(tmpdir(), "qixi-home-")), cfg = mkdtempSync(join(tmpdir(), "qixi-cfg-"));
  mkdirSync(join(home, "Documents"));
  expect(kbChoice(cfg, home)).toEqual({ existing: [], fresh: join(home, "Documents", "Qixi"), suggested: join(home, "Documents", "Qixi") });
});

it("a folder from before is offered first and used where it is; a kept choice or $ZHINU_KB skips the question", () => {
  const home = mkdtempSync(join(tmpdir(), "qixi-home-")), cfg = mkdtempSync(join(tmpdir(), "qixi-cfg-"));
  mkdirSync(join(home, "Desktop", "Zhinu Designs"), { recursive: true });
  const c = kbChoice(cfg, home);
  expect(c.chosen).toBeUndefined();
  expect(c.existing).toEqual([join(home, "Desktop", "Zhinu Designs")]);
  expect(c.fresh).toBe(join(home, "Qixi")); // no Documents folder: in the home folder
  expect(c.suggested).toBe(join(home, "Desktop", "Zhinu Designs"));
  rememberKb(join(home, "Somewhere"), cfg);
  expect(JSON.parse(readFileSync(join(cfg, "kb.json"), "utf8")).path).toBe(join(home, "Somewhere"));
  expect(kbChoice(cfg, home)).toMatchObject({ chosen: join(home, "Somewhere"), suggested: join(home, "Somewhere") });
  process.env.ZHINU_KB = "/tmp/elsewhere";
  expect(kbChoice(cfg, home).chosen).toBe("/tmp/elsewhere");
});

it("Q0004: ~/Desktop/Qixi comes before the old ~/Desktop/Zhinu Designs; a source folder named qixi doesn't count", () => {
  const home = mkdtempSync(join(tmpdir(), "qixi-home-")), cfg = mkdtempSync(join(tmpdir(), "qixi-cfg-"));
  mkdirSync(join(home, "Desktop", "Zhinu Designs"), { recursive: true });
  // A folder called Qixi without _kb/ (on a case-insensitive disk, the source folder "qixi") isn't the knowledge base.
  mkdirSync(join(home, "Desktop", "Qixi"), { recursive: true });
  expect(kbChoice(cfg, home).suggested).toBe(join(home, "Desktop", "Zhinu Designs"));
  mkdirSync(join(home, "Desktop", "Qixi", "_kb"));
  const c = kbChoice(cfg, home);
  expect(c.existing).toEqual([join(home, "Desktop", "Qixi"), join(home, "Desktop", "Zhinu Designs")]);
  expect(c.suggested).toBe(join(home, "Desktop", "Qixi"));
});

it("Q0004: a saved setting naming the old folder, gone after the Desktop tidy, is followed to ~/Desktop/Qixi and rewritten", () => {
  const home = mkdtempSync(join(tmpdir(), "qixi-home-")), cfg = mkdtempSync(join(tmpdir(), "qixi-cfg-"));
  writeFileSync(join(cfg, "workspace.json"), JSON.stringify({ path: "~/Desktop/Zhinu Designs" }));
  mkdirSync(join(home, "Desktop", "Zhinu Designs"), { recursive: true });
  // While the old folder is there, the setting is the person's: kept.
  expect(kbChoice(cfg, home).chosen).toBe(join(home, "Desktop", "Zhinu Designs"));
  rmSync(join(home, "Desktop", "Zhinu Designs"), { recursive: true });
  // Gone, and no Qixi yet: still the setting (the server says the folder is missing; nothing is guessed).
  expect(kbChoice(cfg, home).chosen).toBe(join(home, "Desktop", "Zhinu Designs"));
  mkdirSync(join(home, "Desktop", "Qixi", "_kb"), { recursive: true });
  expect(kbChoice(cfg, home)).toMatchObject({ chosen: join(home, "Desktop", "Qixi"), suggested: join(home, "Desktop", "Qixi") });
  expect(JSON.parse(readFileSync(join(cfg, "kb.json"), "utf8")).path).toBe(join(home, "Desktop", "Qixi"));
  // A setting naming somewhere else that is gone is never redirected.
  rememberKb(join(home, "Elsewhere"), cfg);
  expect(kbChoice(cfg, home).chosen).toBe(join(home, "Elsewhere"));
});

it("Q0004: both folders on the Desktop, or a setting naming the old one while Qixi is there: a one-line warning at start", () => {
  const home = mkdtempSync(join(tmpdir(), "qixi-home-")), cfg = mkdtempSync(join(tmpdir(), "qixi-cfg-"));
  mkdirSync(join(home, "Desktop", "Zhinu Designs"), { recursive: true });
  mkdirSync(join(home, "Desktop", "Qixi", "_kb"), { recursive: true });
  const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
  try {
    expect(kbChoice(cfg, home).suggested).toBe(join(home, "Desktop", "Qixi"));
    expect(warn).toHaveBeenCalledTimes(1);
    expect(String(warn.mock.calls[0]![0])).toContain("both");
    kbChoice(cfg, home); // once per message
    expect(warn).toHaveBeenCalledTimes(1);
    rememberKb(join(home, "Desktop", "Zhinu Designs"), cfg);
    expect(kbChoice(cfg, home).suggested).toBe(join(home, "Desktop", "Zhinu Designs"));
    expect(String(warn.mock.calls[1]![0])).toContain("names the old");
  } finally {
    warn.mockRestore();
  }
});

it("old names still work (D0467): a workspace.json kept before, and $ZHINU_WORKSPACE; kb.json and $ZHINU_KB win", () => {
  const home = mkdtempSync(join(tmpdir(), "qixi-home-")), cfg = mkdtempSync(join(tmpdir(), "qixi-cfg-"));
  writeFileSync(join(cfg, "workspace.json"), JSON.stringify({ path: "~/Old place" }));
  expect(kbChoice(cfg, home).chosen).toBe(join(home, "Old place"));
  rememberKb(join(home, "New place"), cfg);
  expect(kbChoice(cfg, home).chosen).toBe(join(home, "New place"));
  process.env.ZHINU_WORKSPACE = "/tmp/old-env";
  expect(kbChoice(cfg, home).chosen).toBe("/tmp/old-env");
  process.env.ZHINU_KB = "/tmp/new-env";
  expect(kbChoice(cfg, home).chosen).toBe("/tmp/new-env");
});

it("the explorer's folder listing leaves out migration backups (_kb/backups/, D0459)", () => {
  const kb = mkdtempSync(join(tmpdir(), "qixi-list-"));
  for (const p of ["_kb/kb.json", "_kb/backups/qixi-before-projects/products/x/item.json", "production/units/A-1/record.md"]) {
    mkdirSync(join(kb, p, ".."), { recursive: true });
    writeFileSync(join(kb, p), "{}");
  }
  expect(listFiles(kb).map((f) => f.path)).toEqual(["_kb/kb.json", "production/units/A-1/record.md"]);
  expect(listFiles(join(kb, "_kb")).map((f) => f.path)).toEqual(["kb.json"]);
});
