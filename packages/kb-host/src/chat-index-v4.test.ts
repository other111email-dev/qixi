/** The chat index v3 → v4 migration (Qixi Q0019, batch 32 g4): no file moves, a backup first, idempotent, crash-safe. */
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { chatCellsOf, touches } from "@zhinu/kb";
import { migrateChatIndexV4 } from "./chat-index-v4.ts";

const made: string[] = [];
afterEach(() => {
  for (const d of made.splice(0)) rmSync(d, { recursive: true, force: true });
});

const line = (q: string, where: Record<string, string> = {}) => JSON.stringify({ at: "2026-12-01T10:00:00.000Z", by: "Ben", model: "m", question: q, answer: "ok", tools: [], ...where });

/** A knowledge base at kbSchemaVersion 8 whose chat/index.json is v3, as Ben's is before batch 32. */
function v3Kb(): string {
  const kb = mkdtempSync(join(tmpdir(), "qixi-chat-v4-"));
  made.push(kb);
  mkdirSync(join(kb, "_kb"), { recursive: true });
  writeFileSync(join(kb, "_kb/kb.json"), JSON.stringify({ kbSchemaVersion: 8, name: "t" }));
  mkdirSync(join(kb, "chat/chats"), { recursive: true });
  mkdirSync(join(kb, "chat/trash"), { recursive: true });
  // A cell's old transcript (D0468's `item`, no place in its lines); a chat that moved between two cells; a KB chat; a deleted one.
  writeFileSync(join(kb, "chat/chats/transcript-ecc83-pp.jsonl"), `${line("Gain of V1?")}\n`);
  writeFileSync(join(kb, "chat/chats/c2.jsonl"), [line("Divider?", { design: "my/divider", place: "divider", app: "zhinu" }), line("And the LED?", { design: "my/test LED", place: "test LED", app: "zhinu" }), "{broken"].join("\n") + "\n");
  writeFileSync(join(kb, "chat/chats/c3.jsonl"), `${line("Which projects?")}\n`);
  writeFileSync(join(kb, "chat/trash/c4.jsonl"), `${line("Fillet?", { item: "demo-cube", place: "demo-cube", app: "niulang" })}\n`);
  const chats = [
    { id: "transcript-ecc83-pp", title: "Gain of V1?", titleBy: "question", created: "2026-11-01T10:00:00.000Z", last: "2026-11-01T10:00:00.000Z", model: "m", by: "Ben", exchanges: 1, file: "chats/transcript-ecc83-pp.jsonl", item: "ecc83-pp", legacy: true },
    { id: "c2", title: "Divider?", titleBy: "question", created: "2026-12-01T10:00:00.000Z", last: "2026-12-01T10:00:00.000Z", model: "m", by: "Ben", exchanges: 2, file: "chats/c2.jsonl", app: "zhinu", item: "divider" },
    { id: "c3", title: "Which projects?", titleBy: "question", created: "2026-12-01T10:00:00.000Z", last: "2026-12-01T10:00:00.000Z", model: "m", by: "Ben", exchanges: 1, file: "chats/c3.jsonl" },
    { id: "c4", title: "Fillet?", titleBy: "question", created: "2026-12-01T10:00:00.000Z", last: "2026-12-01T10:00:00.000Z", model: "m", by: "Ben", exchanges: 1, file: "trash/c4.jsonl", app: "niulang", item: "demo-cube", trashed: { at: "2026-12-02T00:00:00.000Z", by: "Ben" } },
  ];
  writeFileSync(join(kb, "chat/index.json"), `${JSON.stringify({ schemaVersion: 3, chats }, null, 2)}\n`);
  return kb;
}

const files = (kb: string) => readdirSync(join(kb, "chat"), { recursive: true }).map(String).sort();
const chatText = (kb: string) => Object.fromEntries(["chats/transcript-ecc83-pp.jsonl", "chats/c2.jsonl", "chats/c3.jsonl", "trash/c4.jsonl"].map((f) => [f, readFileSync(join(kb, "chat", f), "utf8")]));

describe("chat index v3 → v4 (Q0019)", () => {
  it("reads each chat's cells from its lines and v3's item, drops item, keeps a backup, moves no file", () => {
    const kb = v3Kb();
    const before = readFileSync(join(kb, "chat/index.json"), "utf8");
    const listed = files(kb), texts = chatText(kb);
    const m = migrateChatIndexV4(kb, { now: "2026-12-11T00:00:00.000Z", by: "test" });
    expect(m).toMatchObject({ already: false, from: 3, to: 4, entries: 4, backup: "_kb/local/backups/chat-index-v4/index.json" });
    expect(readFileSync(join(kb, m.backup!), "utf8")).toBe(before);
    expect(JSON.parse(readFileSync(join(kb, m.record!), "utf8"))).toMatchObject({ migration: "chat-index-v4", decisions: ["Q0019"], from: 3, to: 4, entries: 4 });
    // No chat file moved or changed.
    expect(files(kb)).toEqual(listed);
    expect(chatText(kb)).toEqual(texts);

    const idx = JSON.parse(readFileSync(join(kb, "chat/index.json"), "utf8")) as { schemaVersion: number; chats: Record<string, unknown>[] };
    expect(idx.schemaVersion).toBe(4);
    expect(idx.chats.some((c) => "item" in c)).toBe(false);
    const by = Object.fromEntries(idx.chats.map((c) => [c.id, c.cells]));
    expect(by["transcript-ecc83-pp"]).toEqual([{ name: "ecc83-pp", folder: "ecc83-pp" }]);
    // Both cells it touched, oldest first; v3's item folds into the line that names the same cell.
    expect(by.c2).toEqual([{ id: "my/divider", name: "divider", folder: "divider" }, { id: "my/test LED", name: "test LED", folder: "test LED" }]);
    expect(by.c3).toBeUndefined();
    expect(by.c4).toEqual([{ id: "demo-cube", name: "demo-cube", folder: "demo-cube" }]);
    // Everything else on the entries stays.
    expect(idx.chats.find((c) => c.id === "transcript-ecc83-pp")).toMatchObject({ legacy: true, exchanges: 1, file: "chats/transcript-ecc83-pp.jsonl" });
    expect(idx.chats.find((c) => c.id === "c4")).toMatchObject({ trashed: { by: "Ben" }, file: "trash/c4.jsonl" });
  });

  it("is idempotent: a second run changes nothing and makes no second backup", () => {
    const kb = v3Kb();
    migrateChatIndexV4(kb, { now: "2026-12-11T00:00:00.000Z" });
    const after = readFileSync(join(kb, "chat/index.json"), "utf8");
    expect(migrateChatIndexV4(kb, { now: "2026-12-11T01:00:00.000Z" })).toMatchObject({ already: true, from: 4 });
    expect(readFileSync(join(kb, "chat/index.json"), "utf8")).toBe(after);
    expect(readdirSync(join(kb, "_kb/local/backups/chat-index-v4"))).toEqual(["index.json"]);
  });

  it("finishes after a crash between the backup and the new index (one backup kept)", () => {
    const kb = v3Kb();
    const before = readFileSync(join(kb, "chat/index.json"), "utf8");
    // The crash: the backup is there, the index is still v3.
    mkdirSync(join(kb, "_kb/local/backups/chat-index-v4"), { recursive: true });
    writeFileSync(join(kb, "_kb/local/backups/chat-index-v4/index.json"), before);
    const m = migrateChatIndexV4(kb);
    expect(m).toMatchObject({ already: false, entries: 4, backup: "_kb/local/backups/chat-index-v4/index.json" });
    expect(readdirSync(join(kb, "_kb/local/backups/chat-index-v4"))).toEqual(["index.json"]);
    expect(JSON.parse(readFileSync(join(kb, "chat/index.json"), "utf8")).schemaVersion).toBe(4);
  });

  it("an entry with item added later by an old server is folded in too; a newer index or a folder that isn't a knowledge base is left alone", () => {
    const kb = v3Kb();
    migrateChatIndexV4(kb);
    const idx = JSON.parse(readFileSync(join(kb, "chat/index.json"), "utf8"));
    idx.chats.push({ id: "c5", title: "Late", titleBy: "question", created: "x", last: "x", model: "m", by: "Ben", exchanges: 0, file: "chats/c5.jsonl", item: "ecc83-pp" });
    writeFileSync(join(kb, "chat/index.json"), JSON.stringify(idx));
    expect(migrateChatIndexV4(kb)).toMatchObject({ already: false, from: 4, entries: 1 });
    expect(JSON.parse(readFileSync(join(kb, "chat/index.json"), "utf8")).chats.find((c: { id: string }) => c.id === "c5")).toEqual(expect.objectContaining({ cells: [{ name: "ecc83-pp", folder: "ecc83-pp" }] }));
    // The second backup is the v4 index that had the late entry: kept beside the first.
    expect(readdirSync(join(kb, "_kb/local/backups/chat-index-v4")).sort()).toEqual(["index (2).json", "index.json"]);

    writeFileSync(join(kb, "chat/index.json"), JSON.stringify({ schemaVersion: 9, chats: [] }));
    expect(migrateChatIndexV4(kb)).toMatchObject({ already: false, note: expect.stringMatching(/newer/) });
    expect(JSON.parse(readFileSync(join(kb, "chat/index.json"), "utf8")).schemaVersion).toBe(9);

    const plain = v3Kb();
    rmSync(join(plain, "_kb"), { recursive: true });
    const raw = readFileSync(join(plain, "chat/index.json"), "utf8");
    expect(migrateChatIndexV4(plain)).toMatchObject({ already: true });
    expect(readFileSync(join(plain, "chat/index.json"), "utf8")).toBe(raw);
    expect(existsSync(join(plain, "_kb"))).toBe(false);
  });

  it("a dry run writes nothing", () => {
    const kb = v3Kb();
    const before = readFileSync(join(kb, "chat/index.json"), "utf8");
    expect(migrateChatIndexV4(kb, { dryRun: true })).toMatchObject({ already: false, entries: 4 });
    expect(readFileSync(join(kb, "chat/index.json"), "utf8")).toBe(before);
    expect(existsSync(join(kb, "_kb/local/backups"))).toBe(false);
  });

  it("cells: the same cell by id, folder or name is one; touches finds a chat by any of them", () => {
    const cells = chatCellsOf([{ design: "my/x", place: "X" }, { design: "my/x", place: "X renamed" }, { item: "cube", place: "cube" }, {}], "X");
    expect(cells).toEqual([{ id: "my/x", name: "X", folder: "x" }, { id: "cube", name: "cube", folder: "cube" }]);
    expect(touches(cells, "X")).toBe(true);
    expect(touches(cells, "my/x")).toBe(true);
    expect(touches(cells, "cube")).toBe(true);
    expect(touches(cells, "other")).toBe(false);
  });
  it("a v3 chat's lines on its cell join that cell when the label isn't the folder (batch 32 review fix)", () => {
    // Ben's: a KiCad demo copied to ecc83-pp (label "KiCad demo: ecc83-pp"), a Niulang item labelled unlike its folder.
    const ecc = [{ design: "demo/ecc83", place: "KiCad demo: ecc83-pp" }];
    const resolved = chatCellsOf(ecc, "ecc83-pp", (id) => (id === "demo/ecc83" ? "ecc83-pp" : undefined));
    expect(resolved).toEqual([{ id: "demo/ecc83", name: "KiCad demo: ecc83-pp", folder: "ecc83-pp" }]);
    expect(touches(resolved, "ecc83-pp") && touches(resolved, "demo/ecc83")).toBe(true);
    // Without the server's resolver the demo id says nothing of its folder: two entries, as before (never a wrong merge).
    expect(chatCellsOf(ecc, "ecc83-pp")).toHaveLength(2);
    // `my/<folder>` and a Niulang item id are their folders without a resolver.
    expect(chatCellsOf([{ item: "cube-pyramid", place: "Cube pyramid (test)" }], "cube-pyramid")).toEqual([{ id: "cube-pyramid", name: "Cube pyramid (test)", folder: "cube-pyramid" }]);
    expect(chatCellsOf([{ design: "my/deep demo", place: "Deep demo (v2)" }], "deep demo")).toEqual([{ id: "my/deep demo", name: "Deep demo (v2)", folder: "deep demo" }]);
    // A resolver that throws falls back to the default.
    expect(chatCellsOf([{ design: "my/a", place: "A" }], "a", () => { throw new Error("x"); })).toEqual([{ id: "my/a", name: "A", folder: "a" }]);
  });

  it("migrateChatIndexV4 takes the server's folder resolver", () => {
    const kb = v3Kb();
    writeFileSync(join(kb, "chat/chats/transcript-ecc83-pp.jsonl"), `${line("Gain of V1?", { design: "demo/ecc83", place: "KiCad demo: ecc83-pp" })}\n`);
    migrateChatIndexV4(kb, { folderOf: (id) => (id === "demo/ecc83" ? "ecc83-pp" : undefined) });
    const idx = JSON.parse(readFileSync(join(kb, "chat/index.json"), "utf8")) as { chats: { id: string; cells?: unknown }[] };
    expect(idx.chats.find((c) => c.id === "transcript-ecc83-pp")!.cells).toEqual([{ id: "demo/ecc83", name: "KiCad demo: ecc83-pp", folder: "ecc83-pp" }]);
  });
});
