/** A knowledge base newer than this Qixi: nothing in it is changed (Q0111, point 6.4). */
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { KB_SCHEMA_VERSION, newKbFiles } from "@zhinu/kb";
import { afterEach, expect, it } from "vitest";
import * as host from "./index.ts";

const dirs: string[] = [];
afterEach(() => { for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true }); });
function kbAt(version: unknown) {
  const kb = mkdtempSync(join(tmpdir(), "qixi-newer-"));
  dirs.push(kb);
  host.initKb(kb, newKbFiles("T"));
  writeFileSync(join(kb, "_kb/kb.json"), JSON.stringify({ format: "zhinu-kb", kbSchemaVersion: version, name: "T" }));
  mkdirSync(join(kb, "projects/p/c/hardware"), { recursive: true });
  writeFileSync(join(kb, "projects/p/c/hardware/project.json"), "{}");
  return kb;
}
const all = (kb: string) => readdirSync(kb, { recursive: true, encoding: "utf8" }).sort().map((f) => (statSync(join(kb, f)).isFile() ? `${f}: ${readFileSync(join(kb, f), "utf8")}` : f));
const NEWER = KB_SCHEMA_VERSION + 1;

it("every migration, a write, an open and an init refuse a newer one in plain words, and leave every file as it was", async () => {
  const kb = kbAt(NEWER), was = all(kb);
  const migrations = Object.entries(host).filter(([name, f]) => /^migrate[A-Z]/.test(name) && typeof f === "function") as [string, (kb: string) => unknown][];
  expect(migrations.length).toBeGreaterThan(20);
  for (const [name, f] of migrations) expect(() => f(kb), name).toThrow(host.NewerKbError);
  expect(() => host.initKb(kb, { "x.md": "x" })).toThrow(/Update Qixi/);
  await expect(host.openKb(kb)).rejects.toThrow(/Update Qixi/);
  await expect(host.writeNode(kb, { path: "projects/p/README.md", node: { id: "p", kind: "project" } }, { kind: "human", id: "t" })).rejects.toThrow(/Update Qixi/);
  await expect(host.writeNodes(kb, [1, 2].map((n) => ({ path: `projects/p/${n}.md`, node: { id: `p${n}`, kind: "note" } })), { kind: "human", id: "t" })).rejects.toThrow(/Update Qixi/);
  await expect(host.fixLinks(kb, { apply: true })).rejects.toThrow(/Update Qixi/);
  expect(all(kb)).toEqual(was);
});

it("one whose format can't be told is refused with words of its own, and every file stays", async () => {
  const conflict = `<<<<<<< ours\n{"kbSchemaVersion": ${KB_SCHEMA_VERSION}}\n=======\n{"kbSchemaVersion": ${NEWER}}\n>>>>>>> theirs\n`;
  const migrations = Object.entries(host).filter(([name, f]) => /^migrate[A-Z]/.test(name) && typeof f === "function") as [string, (kb: string) => unknown][];
  for (const text of [conflict, `\ufeff{"format":"zhinu-kb","kbSchemaVersion":${KB_SCHEMA_VERSION}}`, "", "null", "[]", "{}", '{"format":"zhinu-kb"}', '{"kbSchemaVersion":"x"}', '{"kbSchemaVersion":0}']) {
    const kb = kbAt(1);
    writeFileSync(join(kb, "_kb/kb.json"), text);
    const was = all(kb);
    for (const [name, f] of migrations) expect(() => f(kb), `${name} ${text}`).toThrow(host.UnreadableKbError);
    expect(() => host.initKb(kb, { "x.md": "x" })).toThrow(/doesn't say which format/);
    await expect(host.openKb(kb)).rejects.toThrow();
    expect(() => host.refuseInNewerKb(join(kb, "projects/p/new.json"))).toThrow(host.UnreadableKbError);
    expect(all(kb), text).toEqual(was);
  }
});

it("a path in it counts too; this version, an older one, and a folder that is none don't", () => {
  const kb = kbAt(NEWER);
  expect(() => host.refuseInNewerKb(join(kb, "projects/p/not-there/yet.json"))).toThrow(host.NewerKbError);
  for (const v of [KB_SCHEMA_VERSION, 6, 1]) expect(host.whyKbShut(kbAt(v)), String(v)).toBeUndefined();
  expect(host.whyKbShut(tmpdir())).toBeUndefined();
  expect(() => host.refuseInNewerKb(join(kbAt(6), "projects/p/c/hardware/project.json/x"))).not.toThrow(); // under a file
});
