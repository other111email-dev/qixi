/**
 * What ships in the Qixi app and how deep it lands on Windows (Q0049 point 12, batch 40 q5): the pruning keeps what
 * anything imports and every licence, and the path check passes a shallow tree and fails a planted long path.
 */
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
import { listFiles, packageOf, pathReport, pruneTree, specifiers, windowsPrefixes } from "./shipped.ts";

const made: string[] = [];
const tmp = () => {
  const d = mkdtempSync(join(tmpdir(), "zhinu-setup-shipped-"));
  made.push(d);
  return d;
};
afterEach(() => {
  for (const d of made.splice(0)) rmSync(d, { recursive: true, force: true });
});
const put = (root: string, rel: string, text = "x") => {
  mkdirSync(dirname(join(root, rel)), { recursive: true });
  writeFileSync(join(root, rel), text);
};

/** A small pnpm-like tree with the kinds of files the pruning looks at. */
function tree(): string {
  const root = tmp();
  const sdk = ".p/sdk@1/node_modules/sdk";
  put(root, `${sdk}/package.json`, '{"name":"sdk","exports":{"./*":"./dist/*"}}');
  put(root, `${sdk}/dist/index.js`, 'export * from "./server.js";\n//# sourceMappingURL=index.js.map');
  put(root, `${sdk}/dist/server.js`, "export const s = 1;");
  put(root, `${sdk}/dist/index.js.map`, "{}");
  put(root, `${sdk}/dist/index.d.ts`, "export {};");
  put(root, `${sdk}/dist/index.d.mts`, "export {};");
  put(root, `${sdk}/src/index.ts`, "export const s: number = 1;");
  put(root, `${sdk}/LICENSE`, "MIT");
  put(root, `${sdk}/dist/examples/server/demo.js`, 'import "../../index.js";');
  put(root, `${sdk}/dist/examples/LICENSE.md`, "MIT");
  // a package whose examples are imported by Qixi's own code: kept
  const three = ".p/three@1/node_modules/three";
  put(root, `${three}/package.json`, '{"name":"three"}');
  put(root, `${three}/build/three.module.js`, "export const T = 1;");
  put(root, `${three}/examples/jsm/controls/Orbit.js`, 'import { T } from "../../../build/three.module.js";');
  // Qixi's own TypeScript, outside node_modules: never touched
  put(root, "packages/core/src/index.ts", 'import { s } from "sdk/server.js";\nexport const x: number = s;');
  put(root, "packages/core/src/types.d.ts", "export {};");
  put(root, ".p/terser@5/node_modules/terser/dist/.gitkeep", "");
  put(root, "fixtures/kb/.gitkeep", "");
  put(root, "fixtures/kb/.gitignore", "*");
  put(root, "apps/niulang/src/viewer.ts", 'import { Orbit } from "three/examples/jsm/controls/Orbit.js";');
  // pnpm's links: not followed (the workspace package seen through node_modules stays as it is)
  mkdirSync(join(root, "node_modules", "@zhinu"), { recursive: true });
  symlinkSync("../../packages/core", join(root, "node_modules", "@zhinu", "core"));
  symlinkSync("../.p/sdk@1/node_modules/sdk", join(root, "node_modules", "sdk"));
  return root;
}

describe("pruneTree", () => {
  it("drops declarations, source maps, TypeScript sources and unused examples under node_modules; keeps licences, imported examples and Qixi's own files", () => {
    const root = tree();
    const r = pruneTree(root);
    expect(r.broken).toEqual([]);
    const sdk = ".p/sdk@1/node_modules/sdk";
    expect(r.removed).toEqual([
      `${sdk}/dist/examples/server/demo.js`,
      `${sdk}/dist/index.d.mts`,
      `${sdk}/dist/index.d.ts`,
      `${sdk}/dist/index.js.map`,
      `${sdk}/src/index.ts`,
      ".p/terser@5/node_modules/terser/dist/.gitkeep",
      "fixtures/kb/.gitkeep", // electron-builder's copy skips it anywhere
    ]);
    expect(existsSync(join(root, "fixtures/kb/.gitignore"))).toBe(true);
    for (const f of r.removed) expect(existsSync(join(root, f))).toBe(false);
    expect(existsSync(join(root, sdk, "src"))).toBe(false); // left empty, removed
    expect(existsSync(join(root, sdk, "LICENSE"))).toBe(true);
    expect(existsSync(join(root, sdk, "dist/examples/LICENSE.md"))).toBe(true);
    expect(r.keptDirs).toEqual([".p/three@1/node_modules/three/examples"]);
    expect(existsSync(join(root, ".p/three@1/node_modules/three/examples/jsm/controls/Orbit.js"))).toBe(true);
    expect(existsSync(join(root, "packages/core/src/index.ts"))).toBe(true);
    expect(existsSync(join(root, "packages/core/src/types.d.ts"))).toBe(true);
    expect(r.bytes).toBeGreaterThan(0);
  });
  it("stops (removing nothing) when a shipped file imports a file it would drop", () => {
    const root = tree();
    put(root, ".p/sdk@1/node_modules/sdk/dist/odd.js", 'const m = require("./index.js.map");');
    const r = pruneTree(root);
    expect(r.broken).toEqual([{ from: ".p/sdk@1/node_modules/sdk/dist/odd.js", spec: "./index.js.map", to: ".p/sdk@1/node_modules/sdk/dist/index.js.map" }]);
    expect(existsSync(join(root, ".p/sdk@1/node_modules/sdk/dist/index.d.ts"))).toBe(true);
  });
  it("finds a package and the specifiers a file names", () => {
    expect(packageOf(".p/a@1/node_modules/@s/n/dist/x.js")).toEqual({ dir: ".p/a@1/node_modules/@s/n", name: "@s/n" });
    expect(packageOf("node_modules/zod/index.js")).toEqual({ dir: "node_modules/zod", name: "zod" });
    expect(packageOf("packages/core/src/x.ts")).toBeUndefined();
    expect(specifiers(`import a from "a"; export * from './b.js'; const c = require("c/d"); await import('./e.mjs'); import "f";`).sort()).toEqual(["./b.js", "./e.mjs", "a", "c/d", "f"]);
    // JSDoc type imports and commented-out code load nothing (side-channel-list's `@type {import('./list.d.ts')…}`)
    expect(specifiers(`/** @type {import('./list.d.ts').X} */\nvar a = /** @type {import('./b.d.ts').Y} */ (1);\n * @param {import("./c.d.ts").Z} z\n// require("./d.js")\nconst u = "http://x"; require("./e.js");`)).toEqual(["./e.js"]);
  });
});

describe("Windows path check", () => {
  it("names each stage's prefix for a 20-character user name", () => {
    const p = windowsPrefixes(20, "qxab12");
    expect(p.portable).toBe(`C:\\Users\\${"u".repeat(20)}\\AppData\\Local\\Temp\\qxab12\\`);
    expect(p.portable.length).toBe(56);
    expect(p.staging.length).toBe(71);
    expect(p.installed.length).toBe(62);
  });
  it("passes a shallow tree and fails a planted long path, naming it", () => {
    const root = tree();
    const p = windowsPrefixes(20, "qxab12");
    const ok = pathReport([{ name: "installed", prefix: p.installed, dir: root, under: "resources/app/qixi" }], 250);
    expect(ok[0]!.over).toEqual([]);
    expect(ok[0]!.longest[0]!.path.startsWith(`${p.installed}resources\\app\\qixi\\`)).toBe(true);
    const deep = `.p/sdk@1/node_modules/sdk/${"x".repeat(100)}/${"y".repeat(60)}.mjs`;
    put(root, deep);
    const bad = pathReport([{ name: "installed", prefix: p.installed, dir: root, under: "resources/app/qixi" }], 250);
    expect(bad[0]!.over).toHaveLength(1);
    expect(bad[0]!.over[0]!.path.endsWith(`${"y".repeat(60)}.mjs`)).toBe(true);
    expect(bad[0]!.over[0]!.length).toBe(p.installed.length + "resources/app/qixi/".length + deep.length);
  });
  it("the command fails on a planted long path and passes without it", () => {
    const root = tree();
    const main = join(dirname(fileURLToPath(import.meta.url)), "..", "shipped-main.ts");
    const run = () => execFileSync(process.execPath, ["--no-warnings", main, "paths", "--unpack", "qxab12", "--stage", `installed|${root}|resources/app/qixi`, "--stage", `portable|${root}|resources/qp/app/resources/app/qixi`], { encoding: "utf8", stdio: "pipe" });
    expect(run()).toMatch(/paths: installed .*longest/);
    put(root, `.p/sdk@1/node_modules/sdk/${"x".repeat(100)}/${"y".repeat(60)}.mjs`);
    let err = "";
    try {
      run();
    } catch (e) {
      err = String((e as { stderr?: string }).stderr);
    }
    expect(err).toMatch(/OVER 250: \d+ C:\\Users\\u{20}\\AppData\\Local\\Temp\\qxab12\\resources\\qp\\app\\.*y{60}\.mjs/);
    expect(err).toMatch(/would land deeper than 250/);
  });
  it("lists every file, relative with /, not following links", () => {
    const root = tree();
    const files = listFiles(root);
    expect(files).toContain("packages/core/src/index.ts");
    expect(files.some((f) => f.startsWith("node_modules/"))).toBe(false);
  });
});
