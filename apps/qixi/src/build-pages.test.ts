/**
 * The built pages' staleness rule (batch 41 d1, Q0051 amended): an app's pages are stale when an input (file or
 * folder) is newer than its last build; scripts/qixi-server.sh rebuilds them on start and restart.
 */
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { buildPagesApp, PAGES_APPS, PAGES_STAMP, pagesBuiltAt, pagesStale } from "./build-pages.ts";

const HOUR = 3600_000;

/** A small checkout: Zhinü's web folder, a package, the lockfile, and things the rule skips. */
function tree(): string {
  const root = mkdtempSync(join(tmpdir(), "qixi-pages-"));
  const files = [
    "apps/zhinu/web/index.html",
    "apps/zhinu/web/vite.config.ts",
    "apps/zhinu/web/src/main.tsx",
    "apps/niulang/src/main.tsx",
    "packages/core/src/index.ts",
    "packages/core/src/index.test.ts",
    "packages/core/README.md",
    "packages/core/node_modules/x/index.js",
    "packages/server/test/a.ts",
    "pnpm-lock.yaml",
  ];
  for (const f of files) {
    mkdirSync(join(root, f, ".."), { recursive: true });
    writeFileSync(join(root, f), f);
  }
  return root;
}

/** Sets every file and folder under root to `t` (ms). */
function ageAll(root: string, t: number) {
  const walk = (p: string) => {
    for (const e of readdirSync(p, { withFileTypes: true })) {
      const q = join(p, e.name);
      if (e.isDirectory()) walk(q);
      utimesSync(q, t / 1000, t / 1000);
    }
  };
  walk(root);
}

/** "Builds" Zhinü's pages: index.html in dist, then the stamp, all an hour ago; the source two hours ago. */
function built(root: string): void {
  const now = Date.now();
  expect(buildPagesApp(root, "zhinu", { build: (r, i) => (mkdirSync(join(r, i.dist), { recursive: true }), writeFileSync(join(r, i.dist, "index.html"), "<title>built</title>"), true) })).toBe(true);
  ageAll(root, now - 2 * HOUR);
  writeFileSync(join(root, PAGES_APPS.zhinu.dist, PAGES_STAMP), JSON.stringify({ formatVersion: 1, builtAt: now - HOUR }));
}

const touch = (p: string) => {
  const t = Date.now() / 1000;
  utimesSync(p, t, t);
};

describe("built pages: stale when the source is newer than dist (d1)", () => {
  it("never built: missing; built and nothing changed since: current, having looked at every input", () => {
    const root = tree();
    expect(pagesStale(root, "zhinu")).toEqual({ state: "missing", looked: 0 });
    built(root);
    const s = pagesStale(root, "zhinu");
    expect(s.state).toBe("current");
    // apps/zhinu/web (+ src, 3 files), packages (+ core, core/src, index.ts, server), the lockfile: never the skipped ones.
    expect(s.looked).toBe(11);
  });

  it("a changed file in the app, in a package or the lockfile makes it stale, and names the file", () => {
    for (const f of ["apps/zhinu/web/src/main.tsx", "packages/core/src/index.ts", "pnpm-lock.yaml", "apps/zhinu/web/vite.config.ts"]) {
      const root = tree();
      built(root);
      touch(join(root, f));
      expect(pagesStale(root, "zhinu")).toMatchObject({ state: "stale", newer: f });
    }
  });

  it("a file added or deleted makes it stale (its folder changed)", () => {
    const root = tree();
    built(root);
    writeFileSync(join(root, "packages/core/src/new.ts"), "x");
    expect(pagesStale(root, "zhinu")).toMatchObject({ state: "stale", newer: "packages/core/src" });
    const root2 = tree();
    built(root2);
    rmSync(join(root2, "apps/zhinu/web/src/main.tsx"));
    expect(pagesStale(root2, "zhinu")).toMatchObject({ state: "stale", newer: "apps/zhinu/web/src" });
  });

  it("tests, Markdown, node_modules and test folders don't count; another app's source doesn't either", () => {
    const root = tree();
    built(root);
    for (const f of ["packages/core/src/index.test.ts", "packages/core/README.md", "packages/core/node_modules/x/index.js", "packages/server/test/a.ts", "apps/niulang/src/main.tsx"]) touch(join(root, f));
    expect(pagesStale(root, "zhinu").state).toBe("current");
  });

  it("the stamp holds the time the build started: a file saved during the build is newer", () => {
    const root = tree();
    let during = "";
    const t0 = Date.now();
    expect(buildPagesApp(root, "zhinu", {
      build: (r, i) => {
        mkdirSync(join(r, i.dist), { recursive: true });
        writeFileSync(join(r, i.dist, "index.html"), "built");
        // Saved while Vite runs, a moment after the build started.
        during = join(r, "apps/zhinu/web/src/main.tsx");
        const t = (Date.now() + 1000) / 1000;
        utimesSync(during, t, t);
        return true;
      },
    })).toBe(true);
    const stamp = JSON.parse(readFileSync(join(root, PAGES_APPS.zhinu.dist, PAGES_STAMP), "utf8"));
    expect(stamp.formatVersion).toBe(1);
    expect(stamp.builtAt).toBeGreaterThanOrEqual(t0);
    expect(stamp.builtAt).toBeLessThanOrEqual(Date.now());
    expect(pagesStale(root, "zhinu").state).toBe("stale");
  });

  it("a failed build leaves no stamp; a dist built another way counts from its index.html", () => {
    const root = tree();
    expect(buildPagesApp(root, "zhinu", { build: () => false })).toBe(false);
    expect(buildPagesApp(root, "zhinu", { build: () => true })).toBe(false); // "succeeded" but wrote no page
    mkdirSync(join(root, PAGES_APPS.zhinu.dist), { recursive: true });
    writeFileSync(join(root, PAGES_APPS.zhinu.dist, "index.html"), "by hand");
    expect(pagesBuiltAt(root, "zhinu")).toBe(statSync(join(root, PAGES_APPS.zhinu.dist, "index.html")).mtimeMs);
  });

  it("the command line: --check exits 2 (never built), 0 (current), 1 (stale), and builds nothing", () => {
    const root = tree();
    const check = () => spawnSync(process.execPath, [join(import.meta.dirname, "build-pages.ts"), "--check", "--root", root], { encoding: "utf8" });
    expect(check().status).toBe(2);
    built(root);
    // Niulang's too.
    mkdirSync(join(root, PAGES_APPS.niulang.dist), { recursive: true });
    writeFileSync(join(root, PAGES_APPS.niulang.dist, "index.html"), "n");
    writeFileSync(join(root, PAGES_APPS.niulang.dist, PAGES_STAMP), JSON.stringify({ formatVersion: 1, builtAt: Date.now() - HOUR }));
    // Creating dist/ changed apps/niulang's own time: a top folder counts by what is in it only.
    expect(statSync(join(root, "apps/niulang")).mtimeMs).toBeGreaterThan(Date.now() - HOUR);
    const ok = check();
    expect(ok.stdout).toMatch(/zhinu: current/);
    expect(ok.status).toBe(0);
    touch(join(root, "packages/core/src/index.ts"));
    const stale = check();
    expect(stale.stdout).toMatch(/zhinu: packages\/core\/src\/index\.ts is newer/);
    expect(stale.status).toBe(1);
  });
});
