/**
 * Deleting files, folders and a design's board through the command API (batch 14 item 10, D0327): exports go
 * straight to the trash and the index follows; a note linked from two others shows the link report first and
 * `kb check` shows the broken links afterwards; an agent's delete is a proposal a person keeps; restore; units
 * built from a design warn; a design's board removed, undone, and restored; `layout.start` over a board is
 * undoable.
 */
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type Actor, connectSession } from "@zhinu/core";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { serve } from "./index.ts";
import { isDerived, moveToTrash, refusal, TRASH_DIR } from "./trash.ts";
process.env.ZHINU_AGENT_EDITS = "propose"; // written for Manual mode (D0041); Auto, the default since D0380, has its own tests

const WS = mkdtempSync(join(tmpdir(), "zhinu-ws-"));
process.env.ZHINU_KB = WS;
process.env.ZHINU_CONFIG_DIR = mkdtempSync(join(tmpdir(), "zhinu-cfg-"));
process.env.ZHINU_CACHE_DIR = mkdtempSync(join(tmpdir(), "zhinu-cache-"));
process.env.ZHINU_FEATURES = "layout";

const REPO = join(import.meta.dirname, "../../..");
const ben: Actor = { kind: "human", id: "Ben" };
const agent: Actor = { kind: "agent", id: "chat-1", model: "test-model", provider: "vitest (not an AI)", onBehalfOf: "Ben" };

let url = "";
let close: () => void;
beforeAll(async () => {
  const http = await serve(0, { fixtures: join(REPO, "fixtures/kicad") });
  url = `ws://127.0.0.1:${(http.address() as AddressInfo).port}/rpc`;
  close = () => http.close();
});
afterAll(() => close?.());
const connect = (a: Actor) => connectSession(url, a, WebSocket as never);

describe("what counts as derived, and what is never deleted", () => {
  it("classifies paths", () => {
    // v6 (Qixi Q0008): a design is the cell's schematic view; rebuildable files are in derived/, machine folders in _kb/local/.
    expect(isDerived("projects/x/x/views/schematic/derived/exports/bom.csv")).toBe(true);
    expect(isDerived("projects/x/x/views/schematic/derived/exports")).toBe(true);
    expect(isDerived("projects/x/x/views/schematic/derived/circuit.cir")).toBe(true);
    expect(isDerived("projects/x/x/views/layout/derived/exports/layout")).toBe(true);
    expect(isDerived("_kb/local/index/nodes.json")).toBe(true);
    expect(isDerived("_kb/local/metrics/writes.jsonl")).toBe(true);
    expect(isDerived("projects/x/x/views/spice/main/runs/r1")).toBe(false);
    // Runs are kept records (Q0016), scratch runs too (their deck.cir is the only copy): batch 31 review.
    expect(isDerived("projects/x/x/views/simulation/runs/2026-12-09_04-12-03")).toBe(false);
    expect(isDerived("projects/x/x/views/simulation/runs/2026-12-09_04-12-03/points/1/ac/out.raw")).toBe(false);
    expect(isDerived("projects/x/x/views/simulation/scratch/2026-12-09_05-27-45")).toBe(false);
    expect(isDerived("projects/x/x/views/schematic/knowledge/sim/runs/r1")).toBe(false);
    expect(isDerived("projects/x/x/views/schematic/project.json")).toBe(false);
    expect(isDerived("projects/x/x/views/spice/main.cir")).toBe(false);
    expect(isDerived("notes/a.md")).toBe(false);
    expect(refusal("")).toMatch(/whole workspace/);
    expect(refusal(`${TRASH_DIR}/x`)).toMatch(/trash itself/);
    expect(refusal(TRASH_DIR)).toMatch(/trash itself/);
    expect(refusal("projects/x/x/views/schematic/history")).toMatch(/never deleted on its own/);
    expect(refusal("_kb/ownership.md")).toMatch(/own setup/);
    expect(refusal("projects/x/x/views/schematic")).toBeUndefined();
    // Before v6: the same paths in the old places.
    expect(isDerived("projects/x/x/hardware/exports/bom.csv")).toBe(true);
    expect(isDerived("_kb/index/nodes.json")).toBe(true);
    expect(isDerived("projects/x/x/knowledge/sim/runs/r1")).toBe(false);
    expect(isDerived("projects/x/x/hardware/project.json")).toBe(false);
    expect(refusal("_kb/trash/x")).toMatch(/trash itself/);
    expect(refusal("projects/x/x/hardware/history")).toMatch(/never deleted on its own/);
  });
});

describe("files.delete (D0327)", () => {
  it("exports to the trash at once, notes with the link report first, agents as proposals, restore", { timeout: 60_000 }, async () => {
    const c = await connect(ben);
    await c.call("cell.open", { id: "fixture/rc_filter" });
    // An edit, so the design is saved with its exports.
    const { anchors } = await c.call("query.resolve", { target: "R1" });
    await c.call("dispatch", { commands: { type: "symbol.setField", args: { uuid: (anchors[0] as { id: string }).id, name: "Value", value: "4k7" } } });
    await c.call("kb.check", {}); // saves
    const exportsDir = "projects/rc_filter/rc_filter/views/schematic/derived/exports"; // the design's exports (Qixi Q0008)
    expect(existsSync(join(WS, exportsDir, "bom.csv"))).toBe(true);

    // 1. Exports: derived, straight to the trash, for a person without confirming.
    const events: string[] = [];
    c.on("deleted", (e) => events.push(`${e.restored ? "restored" : "deleted"} ${e.paths.join(",")}`));
    const ex = await c.call("files.delete", { paths: ["exports"], root: "design", why: "clean up" });
    expect(ex.status).toBe("trashed");
    if (ex.status !== "trashed") throw new Error("not trashed");
    expect(ex.trash.paths).toEqual([exportsDir]);
    expect(ex.trash).toMatchObject({ by: "Ben", origin: "human", derived: true, why: "clean up", format: "zhinu-trash/1" });
    expect(existsSync(join(WS, exportsDir))).toBe(false);
    expect(existsSync(join(WS, TRASH_DIR, ex.trash.id, "files", exportsDir, "bom.csv"))).toBe(true);
    // The index follows: nothing under exports is a node any more, and the trash isn't indexed.
    const nodes = JSON.stringify((await c.call("files.list", {})).kb!.files.map((f) => f.path));
    expect(nodes).not.toContain("exports/bom.csv");
    expect(nodes).not.toContain(TRASH_DIR);
    const restored = await c.call("files.restore", { id: ex.trash.id });
    expect(restored.entry.restored).toMatchObject({ by: "Ben" });
    expect(existsSync(join(WS, exportsDir, "bom.csv"))).toBe(true);
    await expect(c.call("files.restore", { id: ex.trash.id })).rejects.toThrow(/Already restored/);

    // 2. A note linked from two others: the report comes first, nothing moves without confirm.
    mkdirSync(join(WS, "notes"), { recursive: true });
    writeFileSync(join(WS, "notes/a.md"), "---\nid: note-a\nkind: note\n---\n# Note A\n");
    writeFileSync(join(WS, "notes/b.md"), "# B\nSee [A](a.md).\n");
    writeFileSync(join(WS, "notes/c.md"), "# C\nAlso [the note](a.md).\n");
    const ask = await c.call("files.delete", { paths: ["notes/a.md"] });
    expect(ask.status).toBe("confirm");
    expect(ask.report.links.filter((l) => l.via === "link").map((l) => l.from).sort()).toEqual(["notes/b.md", "notes/c.md"]);
    expect(ask.report.text).toMatch(/2 links from 2 other files will break/);
    expect(existsSync(join(WS, "notes/a.md"))).toBe(true);
    const done = await c.call("files.delete", { paths: ["notes/a.md"], confirm: true });
    expect(done.status).toBe("trashed");
    expect(existsSync(join(WS, "notes/a.md"))).toBe(false);
    const check = (await c.call("kb.check", { all: true })).text;
    expect(check).toMatch(/notes\/b\.md/);
    expect(check).toMatch(/broken|nothing there/i);

    // 3. An agent's delete of a record is a proposal; the files stay until a person keeps it.
    const bot = await connect(agent);
    await bot.call("cell.open", { id: "fixture/rc_filter" });
    const prop = await bot.call("files.delete", { paths: ["notes/b.md"], why: "the user asked to remove note B" });
    expect(prop.status).toBe("proposed");
    if (prop.status !== "proposed") throw new Error("not proposed");
    expect(prop.proposal).toMatchObject({ by: "test-model", origin: "ai", onBehalfOf: "Ben", status: "pending" });
    expect(existsSync(join(WS, "notes/b.md"))).toBe(true);
    await expect(bot.call("files.decideDelete", { id: prop.proposal.id, decision: "accepted" })).rejects.toThrow(/Only a person/);
    expect((await c.call("files.trash", {})).proposals.map((p) => p.id)).toEqual([prop.proposal.id]);
    const kept = await c.call("files.decideDelete", { id: prop.proposal.id, decision: "accepted" });
    expect(kept.proposal.status).toBe("accepted");
    expect(kept.trash).toMatchObject({ by: "test-model", origin: "ai", decidedBy: { by: "Ben" }, proposal: prop.proposal.id });
    expect(existsSync(join(WS, "notes/b.md"))).toBe(false);
    // An agent's delete of exports goes straight to the trash (derived).
    const agentEx = await bot.call("files.delete", { paths: [exportsDir] });
    expect(agentEx.status).toBe("trashed");
    // And a dropped proposal keeps the files.
    const p2 = await bot.call("files.delete", { paths: ["notes/c.md"] });
    if (p2.status !== "proposed") throw new Error("not proposed");
    await c.call("files.decideDelete", { id: p2.proposal.id, decision: "rejected" });
    expect(existsSync(join(WS, "notes/c.md"))).toBe(true);
    expect((await c.call("files.trash", {})).proposals).toEqual([]);

    // 4. Restore the note: the links work again.
    const trash = await c.call("files.trash", {});
    const noteA = trash.entries.find((e) => e.paths.includes("notes/a.md"))!;
    await c.call("files.restore", { id: noteA.id });
    expect(readFileSync(join(WS, "notes/a.md"), "utf8")).toContain("Note A");
    // Restoring over something that's there now refuses.
    writeFileSync(join(WS, "notes/b.md"), "# B again\n");
    const noteB = trash.entries.find((e) => e.paths.includes("notes/b.md"))!;
    await expect(c.call("files.restore", { id: noteB.id })).rejects.toThrow(/Something is at notes\/b\.md/);

    // 5. Refusals: outside the workspace, the history alone, the trash.
    await expect(c.call("files.delete", { paths: ["../etc"] })).rejects.toThrow(/outside the knowledge base/);
    await expect(c.call("files.delete", { paths: ["projects/rc_filter/rc_filter/views/schematic/history"] })).rejects.toThrow(/history/);
    expect(events.some((e) => e.startsWith(`deleted ${exportsDir}`))).toBe(true);
    expect(events.some((e) => e.startsWith("restored"))).toBe(true);
    c.close();
    bot.close();
  });

  it("warns about units built from a design, and closes the design when its folder goes", { timeout: 60_000 }, async () => {
    const c = await connect(ben);
    await c.call("cell.open", { id: "fixture/rc_filter" });
    await c.call("kb.check", {});
    // A unit in the old place (production/units/ at the top, still read): it stays when its cell goes, so the report warns.
    mkdirSync(join(WS, "production/units/RC-1"), { recursive: true });
    writeFileSync(join(WS, "production/units/RC-1/record.md"), "---\nserial: RC-1\ntype: board\nitem: projects/rc_filter/rc_filter/views/schematic\n---\n");
    const ask = await c.call("files.delete", { paths: ["projects/rc_filter/rc_filter"] });
    expect(ask.status).toBe("confirm");
    expect(ask.report.units).toEqual(["RC-1"]);
    expect(ask.report.open).toEqual(["fixture/rc_filter"]);
    expect(ask.report.text).toMatch(/Units built from it: RC-1/);
    const gone: string[][] = [];
    c.on("deleted", (e) => gone.push(e.designs));
    const done = await c.call("files.delete", { paths: ["projects/rc_filter/rc_filter"], confirm: true });
    expect(done.status).toBe("trashed");
    expect(existsSync(join(WS, "projects/rc_filter/rc_filter"))).toBe(false);
    await new Promise((r) => setTimeout(r, 300));
    expect(gone.flat()).toContain("fixture/rc_filter");
    // Nothing writes it back (autosave of the closed design).
    await new Promise((r) => setTimeout(r, 1500));
    expect(existsSync(join(WS, "projects/rc_filter/rc_filter/views/schematic/schematic.jsonl"))).toBe(false);
    // The unit stays readable.
    expect(existsSync(join(WS, "production/units/RC-1/record.md"))).toBe(true);
    if (done.status === "trashed") await c.call("files.restore", { id: done.trash.id });
    expect(existsSync(join(WS, "projects/rc_filter/rc_filter/views/schematic/schematic.jsonl"))).toBe(true);
    c.close();
  });
});

describe("layout.remove (D0327)", () => {
  it("removes the board, keeps the schematic, undoes, restores; layout.start over a board is undoable", { timeout: 60_000 }, async () => {
    const c = await connect(ben);
    await c.call("cell.open", { id: "fixture/rc_filter" });
    const started = await c.call("layout.start", { from: "blank", size: { w: 30, h: 20 } });
    expect(started.text).toMatch(/Started/);
    const folder = "projects/rc_filter/rc_filter/views/layout"; // the cell's layout view (Qixi Q0008)
    expect(existsSync(join(WS, folder, "layout.jsonl"))).toBe(true); // D0483

    // layout.start over it: Undo brings the old board back, a copy is in the trash.
    const over = await c.call("layout.start", { from: "blank", size: { w: 50, h: 40 }, replace: true });
    expect(over.text).toMatch(/replaced a board with 0 parts: Undo \(layout.undo\) brings that one back; a copy is in the trash/);
    const outlineW = async () => JSON.stringify((await c.call("layout.get", {})).layout);
    expect(await outlineW()).toContain("50000000");
    await c.call("layout.undo", {});
    expect(await outlineW()).toContain("30000000");
    expect(await outlineW()).not.toContain("50000000");
    await c.call("layout.redo", {});
    expect(await outlineW()).toContain("50000000");

    // Remove: confirm first, then to the trash; the schematic stays.
    const ask = await c.call("layout.remove", {});
    expect(ask.status).toBe("confirm");
    const r = await c.call("layout.remove", { confirm: true, why: "start again later" });
    expect(r.status).toBe("trashed");
    expect(r.text).toMatch(/Removed the board/);
    expect((await c.call("layout.get", {})).layout).toBeNull();
    expect(existsSync(join(WS, folder))).toBe(false);
    expect((await c.call("query.resolve", { target: "R1" })).anchors.length).toBe(1);
    // Undo brings it back (files too); redo removes it again; restore from the trash after that.
    await c.call("layout.undo", {});
    expect((await c.call("layout.get", {})).layout).not.toBeNull();
    expect(existsSync(join(WS, folder, "layout.jsonl"))).toBe(true); // D0483
    await c.call("layout.redo", {});
    expect((await c.call("layout.get", {})).layout).toBeNull();
    expect(existsSync(join(WS, folder))).toBe(false);
    const entry = (await c.call("files.trash", {})).entries.find((e) => e.board === "fixture/rc_filter" && e.paths.includes(folder) && !e.restored)!;
    await c.call("files.restore", { id: entry.id });
    expect((await c.call("layout.get", {})).layout).not.toBeNull();

    // An agent's removal is a proposal.
    const bot = await connect(agent);
    await bot.call("cell.open", { id: "fixture/rc_filter" });
    const p = await bot.call("layout.remove", { why: "the user asked to delete the board" });
    expect(p.status).toBe("proposed");
    expect((await c.call("layout.get", {})).layout).not.toBeNull();
    if (p.status !== "proposed") throw new Error("not proposed");
    await c.call("files.decideDelete", { id: p.proposal.id, decision: "accepted" });
    expect((await c.call("layout.get", {})).layout).toBeNull();
    expect((await c.call("query.resolve", { target: "R1" })).anchors.length).toBe(1);
    c.close();
    bot.close();
  });
});

it.skipIf(process.platform === "win32" || process.getuid?.() === 0)("several at once: when one can't be moved, those moved before it go back, and the trash has no entry", () => {
  const ws = mkdtempSync(join(tmpdir(), "zhinu-trash-"));
  for (const d of ["a", "locked/b"]) (mkdirSync(join(ws, d), { recursive: true }), writeFileSync(join(ws, d, "x.md"), d));
  chmodSync(join(ws, "locked"), 0o555);
  try {
    expect(() => moveToTrash(ws, ["a", "locked/b"], { who: { by: "Ben", origin: "human" }, at: "2026-12-24T00:00:00.000Z" })).toThrow();
  } finally {
    chmodSync(join(ws, "locked"), 0o755);
  }
  expect(readFileSync(join(ws, "a/x.md"), "utf8")).toBe("a");
  expect(readFileSync(join(ws, "locked/b/x.md"), "utf8")).toBe("locked/b");
  expect(readdirSync(join(ws, TRASH_DIR))).toEqual([]);
});
