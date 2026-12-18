/**
 * Tests never open the person's real knowledge base (D0467). The Qixi server sets ZHINU_KB to it, and ZHINU_KB
 * wins over ZHINU_WORKSPACE, so a test that isolates itself with only ZHINU_WORKSPACE would open it when run from
 * a process that inherited ZHINU_KB. Every test (and e2e server) that names ZHINU_WORKSPACE also sets or deletes
 * ZHINU_KB, and every test that starts a Zhinü or Qixi server sets ZHINU_KB or passes its own folder.
 */
import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { expect, it } from "vitest";

const REPO = join(import.meta.dirname, "../../..");
const SKIP = new Set(["node_modules", ".git", ".claude", "dist", "test-results", "playwright-report"]);

function files(dir: string, out: string[] = []): string[] {
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    if (SKIP.has(e.name) || e.name.startsWith(".")) continue;
    const p = join(dir, e.name);
    if (e.isDirectory()) files(p, out);
    else if (/\.(ts|tsx|mjs)$/.test(e.name)) out.push(p);
  }
  return out;
}

const all = ["apps", "packages", "tests", "scripts"].flatMap((d) => files(join(REPO, d)));
const isTest = (f: string) => /\.test\.tsx?$/.test(f) || f.includes(`${join("tests", "e2e")}`);
const setsKb = (s: string) => /ZHINU_KB\s*[:=]|delete (process\.)?env(\.ZHINU_KB|\["ZHINU_KB"\])/.test(s);

it("a test that sets ZHINU_WORKSPACE sets or deletes ZHINU_KB too", () => {
  const bad = all.filter(isTest).filter((f) => {
    const s = readFileSync(f, "utf8");
    return /ZHINU_WORKSPACE\s*[:=]/.test(s) && !setsKb(s);
  });
  expect(bad.map((f) => relative(REPO, f))).toEqual([]);
});

it("a test that starts a server sets ZHINU_KB or gives it a folder", () => {
  const bad = all.filter((f) => /\.test\.tsx?$/.test(f)).filter((f) => {
    const s = readFileSync(f, "utf8");
    return /\b(serve|startQixiServer)\(/.test(s) && !setsKb(s) && !/\bworkspace:\s*\S/.test(s);
  });
  expect(bad.map((f) => relative(REPO, f))).toEqual([]);
});
