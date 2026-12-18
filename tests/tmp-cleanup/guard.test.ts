// Guard (docs/later.md N): no test may make temp folders without something removing them.
//  - Vitest: every package that runs vitest has the clean-up setup file (setup.ts) in its vitest config, so
//    every mkdtemp in its tests is removed after the test file; a *.test.ts outside such a package must remove its own.
//  - Playwright: every config makes the run's temp folder and removes it (run-tmp.ts), the servers' `mktemp -d`
//    go inside it, and every e2e file that calls mkdtemp puts it in the run's folder or removes it itself.
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { describe, expect, test } from "vitest";

const ROOT = resolve(import.meta.dirname, "../..");
const files = execFileSync("git", ["ls-files", "--cached", "--others", "--exclude-standard"], { cwd: ROOT, encoding: "utf8" })
  .split("\n").filter((f) => f && existsSync(join(ROOT, f)));
const read = (f: string) => readFileSync(join(ROOT, f), "utf8");
const MKDTEMP = /\bmkdtemp(Sync)?\s*\(/;
const REMOVES = /\brm(Sync)?\s*\(/;

const packages = files.filter((f) => /^(packages\/[^/]+|apps\/[^/]+|apps\/zhinu\/[^/]+|tests\/[^/]+)\/package\.json$/.test(f)).map(dirname);
const vitestPackages = packages.filter((p) => /\bvitest\b/.test(JSON.parse(read(`${p}/package.json`)).scripts?.test ?? ""));

describe("vitest packages", () => {
  test("there are some (the list is read right)", () => {
    expect(vitestPackages).toEqual(expect.arrayContaining(["packages/server", "packages/kb-niulang", "tests/kicad-oracle", "apps/zhinu/web"]));
  });

  test.each(vitestPackages)("%s runs the temp-folder clean-up", (p) => {
    const config = ["vitest.config.ts", "vitest.config.mts"].map((c) => `${p}/${c}`).find((c) => files.includes(c));
    expect(config, `${p} has no vitest.config.ts: add one with setupFiles: [".../tests/tmp-cleanup/setup.ts"]`).toBeDefined();
    const m = /setupFiles:\s*\[[^\]]*"([^"]*tmp-cleanup\/setup\.ts)"/.exec(read(config!));
    expect(m, `${config} doesn't list tests/tmp-cleanup/setup.ts in setupFiles`).not.toBeNull();
    expect(resolve(ROOT, p, m![1]!)).toBe(join(ROOT, "tests/tmp-cleanup/setup.ts"));
  });

  test("a test file that calls mkdtemp is in one of them, or removes what it makes", () => {
    const bad = files
      .filter((f) => /\.test\.tsx?$/.test(f) && !f.startsWith("tests/tmp-cleanup/fixture/"))
      .filter((f) => MKDTEMP.test(read(f)) && !vitestPackages.some((p) => f.startsWith(`${p}/`)) && !REMOVES.test(read(f)));
    expect(bad).toEqual([]);
  });
});

describe("e2e", () => {
  const configs = files.filter((f) => /^tests\/e2e\/(.*\/)?playwright\.config\.ts$/.test(f));

  test.each(configs)("%s makes the run's temp folder, removes it, and its servers use it", (c) => {
    const text = read(c);
    expect(text).toMatch(/\brunTmp\(\)/);
    expect(text).toMatch(/globalTeardown:\s*"(\.\.\/|\.\/)run-tmp\.ts"/);
    // A bare `mktemp -d` in a web server's command would leave a folder in /tmp after every run.
    for (const m of text.matchAll(/mktemp\s[^)]*/g)) expect(m[0], c).toContain('-p "$ZHINU_E2E_TMP"');
  });

  test("an e2e file that calls mkdtemp uses the run's folder or removes it itself", () => {
    const bad = files
      .filter((f) => f.startsWith("tests/e2e/") && /\.(ts|mjs|js)$/.test(f) && f !== "tests/e2e/run-tmp.ts")
      .filter((f) => MKDTEMP.test(read(f)) && !REMOVES.test(read(f)) && !/run-tmp\.ts"/.test(read(f)));
    expect(bad).toEqual([]);
  });
});
