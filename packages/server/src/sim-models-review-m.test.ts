/**
 * Batch 32 group M review fixes (Q0020, D0510): a model entry's own "entry" field never names where a write goes (its
 * folder does), and the model library reads no symbolic links.
 */
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { describe, expect, it } from "vitest";
import { type Actor, SimModelWrite } from "@zhinu/core";
import { newKbFiles } from "@zhinu/kb";
import { initKb } from "@zhinu/kb-host";
import { loadModels, writeModel } from "./sim/models.ts";

const agent: Actor = { kind: "agent", id: "claude-opus-5-5", model: "claude-opus-5-5", provider: "anthropic" } as Actor;
const input = (text = ".subckt ZQ1 a k\nR1 a k 1k\n.ends\n") =>
  SimModelWrite.parse({ part: { mpn: "ZQ1" }, form: "subckt", text, name: "ZQ1", ports: ["a", "k"], datasheet: { source: "test" }, method: "test" });
function kb(): string {
  const ws = mkdtempSync(join(tmpdir(), "zhinu-review-m-"));
  initKb(ws, newKbFiles("review m"));
  return ws;
}

describe("an entry's folder names it, never its entry.json (review finding 2)", () => {
  it("a sidecar saying entry ../../… is read as its folder's entry, and a write stays inside the cell", async () => {
    const ws = kb();
    const first = await writeModel(ws, input(), agent);
    const dir = join(ws, first.entry.path.replace(/\/entry\.json$/, ""));
    const outside = mkdtempSync(join(tmpdir(), "zhinu-review-m-out-"));
    const side = JSON.parse(readFileSync(join(dir, "entry.json"), "utf8"));
    side.entry = `../../../../../../../../../../..${outside}/p`;
    writeFileSync(join(dir, "entry.json"), JSON.stringify(side));
    const listed = loadModels(ws).find((m) => m.path === first.entry.path)!;
    expect(listed.doc.entry).toBe(first.entry.doc.entry);
    const again = await writeModel(ws, input(".subckt ZQ1 a k\nR1 a k 2k\n.ends\n"), agent);
    expect(again.entry.path).toBe(first.entry.path);
    expect(readdirSync(outside)).toEqual([]);
    expect(readFileSync(join(dir, `${first.entry.doc.entry}.lib`), "utf8")).toContain("2k");
  });
});

describe("the model library reads no symbolic links (review finding 4)", () => {
  it("skips a linked model file, a linked entry folder and a linked common/sim-models, and says which", async () => {
    const ws = kb();
    const first = await writeModel(ws, input(), agent);
    const cellDir = first.entry.path.replace(/\/views\/models\/.*$/, "");
    const elsewhere = mkdtempSync(join(tmpdir(), "zhinu-review-m-else-"));
    writeFileSync(join(elsewhere, "secret.lib"), ".subckt S a k\nR1 a k 1\n.ends\n");
    // A second entry whose model file is a link out of the knowledge base.
    const e2 = join(ws, cellDir, "views/models/linked");
    mkdirSync(e2, { recursive: true });
    const side = JSON.parse(readFileSync(join(ws, first.entry.path), "utf8"));
    writeFileSync(join(e2, "entry.json"), JSON.stringify({ ...side, entry: "linked", file: "linked.lib" }));
    symlinkSync(join(elsewhere, "secret.lib"), join(e2, "linked.lib"));
    // A third whose whole folder is a link.
    mkdirSync(join(elsewhere, "e3"));
    writeFileSync(join(elsewhere, "e3/entry.json"), JSON.stringify({ ...side, entry: "e3" }));
    writeFileSync(join(elsewhere, "e3/agent.lib"), ".subckt S a k\nR1 a k 1\n.ends\n");
    symlinkSync(join(elsewhere, "e3"), join(ws, cellDir, "views/models/e3"));
    // The old common/sim-models/ as a link.
    mkdirSync(join(ws, "common"), { recursive: true });
    mkdirSync(join(elsewhere, "sm/X"), { recursive: true });
    symlinkSync(join(elsewhere, "sm"), join(ws, "common/sim-models"));
    const skipped: string[] = [];
    const all = loadModels(ws, skipped);
    expect(all.map((m) => m.doc.entry)).toEqual([first.entry.doc.entry]);
    expect(skipped.sort()).toEqual(["common/sim-models", `${cellDir}/views/models/e3`, `${cellDir}/views/models/linked/linked.lib`].sort());
    expect(existsSync(dirname(join(ws, first.entry.path)))).toBe(true);
  });
});
