/** A take-in cut short by a stopped computer is undone when the server next starts (Q0063). */
import { mkdirSync, mkdtempSync, existsSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import type { Server } from "node:http";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, expect, it } from "vitest";
import { serve } from "../index.ts";
import { swapIn, undoSwap } from "./swap.ts";

const dirs: string[] = [];
let http: Server | undefined;
afterEach(() => { http?.close(); http = undefined; for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true }); });
const kbWith = (files: Record<string, string>) => {
  const kb = mkdtempSync(join(tmpdir(), "zhinu-swap-"));
  dirs.push(kb);
  for (const [p, t] of Object.entries(files)) (mkdirSync(dirname(join(kb, p)), { recursive: true }), writeFileSync(join(kb, p), t));
  return kb;
};
const plan = { kind: "taking-in", schemaVersion: 1, puts: ["projects/p/a", "projects/p/b", "projects/new/c", "projects/p/README.md"], replaced: ["projects/p/a", "projects/p/b"], trash: "t1", made: ["projects/new"] };
const meta = { who: { by: "Olga", origin: "human" as const }, at: "2026-12-24T00:00:00.000Z", why: "test" };

it("stopped between two moves: at the next start what was here is back, what wasn't is gone", async () => {
  // a was moved away and theirs put in; b is still the person's; c is in; the page isn't yet.
  const kb = kbWith({ "_kb/local/taking-in.json": JSON.stringify(plan), "_kb/local/trash/t1/entry.json": "{}", "_kb/local/trash/t1/files/projects/p/a/README.md": "my a", "projects/p/a/README.md": "their a", "projects/p/a/extra.md": "theirs", "projects/p/b/README.md": "my b", "projects/new/c/README.md": "their c" });
  http = await serve(0, {}, { workspace: kb });
  expect(readFileSync(join(kb, "projects/p/a/README.md"), "utf8")).toBe("my a");
  expect(readdirSync(join(kb, "projects/p/a"))).toEqual(["README.md"]);
  expect(readFileSync(join(kb, "projects/p/b/README.md"), "utf8")).toBe("my b");
  expect(existsSync(join(kb, "projects/new"))).toBe(false);
  expect(existsSync(join(kb, "_kb/local/taking-in.json"))).toBe(false);
  expect(existsSync(join(kb, "_kb/local/trash/t1"))).toBe(false);
});

it("a plan that names a place outside is not followed", () => {
  const kb = kbWith({ "_kb/local/taking-in.json": JSON.stringify({ ...plan, puts: ["../x"], replaced: [], made: [] }) });
  writeFileSync(join(kb, "../zhinu-swap-x"), "x");
  expect(() => undoSwap(kb)).toThrow(/outside/);
  rmSync(join(kb, "../zhinu-swap-x"));
});

it("a failure halfway puts everything back at once, and says so", () => {
  const kb = kbWith({ "projects/p/a/README.md": "my a", "ready/a/README.md": "their a" });
  expect(() => swapIn(kb, [{ from: join(kb, "ready/a"), to: "projects/p/a" }, { from: join(kb, "ready/none"), to: "projects/new/c" }], ["projects/p/a"], meta)).toThrow(/Everything here is as it was/);
  expect(readFileSync(join(kb, "projects/p/a/README.md"), "utf8")).toBe("my a");
  expect(existsSync(join(kb, "projects/new"))).toBe(false);
  expect(readdirSync(join(kb, "_kb/local/trash"))).toEqual([]);
  expect(existsSync(join(kb, "_kb/local/taking-in.json"))).toBe(false);
});

it("N2: undone only at the next start, what people did meanwhile is in the trash, not gone", async () => {
  const kb = kbWith({ "_kb/local/taking-in.json": JSON.stringify(plan), "_kb/local/trash/t1/entry.json": "{}", "_kb/local/trash/t1/files/projects/p/a/README.md": "my a", "projects/p/a/README.md": "their a, worked on for a day", "projects/p/b/README.md": "my b", "projects/new/c/README.md": "their c, worked on too" });
  http = await serve(0, {}, { workspace: kb });
  expect(readFileSync(join(kb, "projects/p/a/README.md"), "utf8")).toBe("my a");
  const [entry, ...none] = readdirSync(join(kb, "_kb/local/trash"));
  expect(none).toEqual([]);
  const files = join(kb, "_kb/local/trash", entry!, "files/projects");
  expect(readFileSync(join(files, "p/a/README.md"), "utf8")).toBe("their a, worked on for a day");
  expect(readFileSync(join(files, "new/c/README.md"), "utf8")).toBe("their c, worked on too");
  expect(JSON.parse(readFileSync(join(kb, "_kb/local/trash", entry!, "entry.json"), "utf8"))).toMatchObject({ paths: ["projects/new/c", "projects/p/a"] });
});

it("N9: a note that can't be read names itself and says what to do, and nothing is touched", () => {
  for (const t of ["", "null", "{}", JSON.stringify({ ...plan, puts: "x" })]) {
    const kb = kbWith({ "_kb/local/taking-in.json": t, "projects/p/a/README.md": "my a", "ready/a/README.md": "a" });
    expect(() => undoSwap(kb), t).toThrow(/taking-in\.json can't be read.*delete that file/);
    expect(() => swapIn(kb, [{ from: join(kb, "ready/a"), to: "projects/p/z" }], [], meta), t).toThrow(/taking-in\.json can't be read.*delete that file/);
    expect(existsSync(join(kb, "projects/p/z"))).toBe(false);
  }
});
