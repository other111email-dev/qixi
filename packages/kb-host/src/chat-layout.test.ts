import { existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { CHAT_LAYOUT_PENDING, migrateChatLayout } from "./chat-layout.ts";

const dirs: string[] = [];
afterEach(() => { for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true }); });
const j = (v: unknown) => `${JSON.stringify(v, null, 2)}\n`;
const line = (v: unknown) => `${JSON.stringify(v)}\n`;

/**
 * A kbSchemaVersion 4 knowledge base shaped like Ben's on 2026-12-04: the knowledge base's own chat/ (an index with a
 * trashed `transcript` chat and a Niulang chat, kept ink and whiteboards), a Zhinü design with a chat from before
 * D0315 (transcript.jsonl and an image) and whiteboards, one with a chat index (a chat and a deleted one) and a
 * whiteboard whose name is taken in chat/whiteboards/, and a Niulang item's mechanical/chat/.
 */
function v4(): string {
  const kb = mkdtempSync(join(tmpdir(), "qixi-chat-layout-"));
  dirs.push(kb);
  const w = (rel: string, text: string) => { mkdirSync(dirname(join(kb, rel)), { recursive: true }); writeFileSync(join(kb, rel), text); };
  w("_kb/kb.json", j({ format: "zhinu-kb", kbSchemaVersion: 4, name: "Zhinu Designs" }));
  w("chat/README.md", "# Chat\n");
  w("chat/index.json", j({ schemaVersion: 2, chats: [
    { id: "transcript", title: "how many holes on pcb?", titleBy: "question", created: "2026-11-26T18:02:33.943Z", last: "2026-11-26T22:20:56.258Z", model: "m", by: "Ben", exchanges: 1, file: "trash/transcript.jsonl", trashed: { at: "2026-12-02T04:55:03.846Z", by: "Ben" } },
    { id: "2026-12-03T03-15-37-878-quf9", title: "custom parts?", titleBy: "question", created: "2026-12-03T03:15:58.157Z", last: "2026-12-03T03:16:40.570Z", model: "m", by: "Ben", exchanges: 1, file: "chats/2026-12-03T03-15-37-878-quf9.jsonl", app: "niulang" },
  ] }));
  w("chat/trash/transcript.jsonl", line({ question: "how many holes on pcb?", at: "2026-11-26T18:02:33.943Z" }));
  w("chat/chats/2026-12-03T03-15-37-878-quf9.jsonl", line({ question: "custom parts?", at: "2026-12-03T03:15:58.157Z" }));
  w("chat/attachments/2026-11-18T01-56-18-409Z-0.png", "top png");
  w("chat/whiteboards/Whiteboard 1.json", j({ schemaVersion: 1, id: "wb-top", kind: "whiteboard", name: "Whiteboard 1", strokes: [], shapes: [] }));
  // rc_filter: a design with a chat from before D0315 and an image whose name the top already has.
  w("projects/rc_filter/rc_filter/hardware/project.json", j({ format: "zhinu", name: "rc_filter", rootFile: "rc_filter.kicad_sch", sheets: {} }));
  w("projects/rc_filter/rc_filter/hardware/chat/transcript.jsonl",
    line({ question: "what is R1?", answer: "a resistor", at: "2026-11-18T01:56:18.409Z", by: "Ben", model: "m", tools: [], attachments: [{ image: "attachments/2026-11-18T01-56-18-409Z-0.png" }] }) +
    line({ question: "and C1?", answer: "a capacitor", at: "2026-11-18T02:00:00.000Z", by: "Ben", model: "m2", tools: [] }));
  w("projects/rc_filter/rc_filter/hardware/chat/attachments/2026-11-18T01-56-18-409Z-0.png", "rc png");
  w("projects/rc_filter/rc_filter/hardware/whiteboards/Idea 1.json", j({ id: "wb-idea", name: "Idea 1", shapes: [], strokes: [] }));
  // test LED: a chat index (D0315) with a chat and a deleted one, a backup untangle left, a board named like the top's.
  w("projects/test LED/test LED/hardware/project.json", j({ format: "zhinu", name: "test LED", rootFile: "led.kicad_sch", sheets: {} }));
  w("projects/test LED/test LED/hardware/chat/index.json", j({ schemaVersion: 2, chats: [
    { id: "2026-11-20T10-00-00-000-abcd", title: "LED current", titleBy: "person", created: "2026-11-20T10:00:00.000Z", last: "2026-11-20T10:05:00.000Z", model: "m", by: "Ben", exchanges: 1, file: "chats/2026-11-20T10-00-00-000-abcd.jsonl" },
    { id: "2026-11-21T10-00-00-000-efgh", title: "gone", titleBy: "question", created: "2026-11-21T10:00:00.000Z", last: "2026-11-21T10:00:00.000Z", model: "m", by: "Ben", exchanges: 1, file: "trash/2026-11-21T10-00-00-000-efgh.jsonl", trashed: { at: "2026-11-22T00:00:00.000Z", by: "Ben" } },
  ] }));
  w("projects/test LED/test LED/hardware/chat/chats/2026-11-20T10-00-00-000-abcd.jsonl", line({ question: "LED current?", at: "2026-11-20T10:00:00.000Z", by: "Ben" }));
  w("projects/test LED/test LED/hardware/chat/trash/2026-11-21T10-00-00-000-efgh.jsonl", line({ question: "gone", at: "2026-11-21T10:00:00.000Z", by: "Ben" }));
  w("projects/test LED/test LED/hardware/chat/transcript.jsonl.before-untangle-2026-11-28", "old\n");
  w("projects/test LED/test LED/hardware/whiteboards/Whiteboard 1.json", j({ id: "wb-led", name: "Whiteboard 1", shapes: [], strokes: [] }));
  w("projects/test LED/test LED/hardware/whiteboards/notes.txt", "mine\n");
  // demo-cube: a Niulang item's chat (D0316).
  w("projects/demo-cube/demo-cube/cell.json", j({ id: "demo-cube", kind: "cell" }));
  w("projects/demo-cube/demo-cube/mechanical/chat/index.json", j({ schemaVersion: 2, chats: [
    { id: "2026-11-28T02-46-46-822-iz3c", title: "fillet", titleBy: "question", created: "2026-11-28T02:46:46.822Z", last: "2026-11-28T02:47:19.256Z", model: "m", by: "Ben", exchanges: 1, file: "chats/2026-11-28T02-46-46-822-iz3c.jsonl", app: "niulang" },
  ] }));
  w("projects/demo-cube/demo-cube/mechanical/chat/chats/2026-11-28T02-46-46-822-iz3c.jsonl", line({ question: "fillet?", at: "2026-11-28T02:46:46.822Z", by: "Ben", attachments: [{ image: "attachments/2026-11-28T02-47-19-256Z-0.png" }] }));
  w("projects/demo-cube/demo-cube/mechanical/chat/attachments/2026-11-28T02-47-19-256Z-0.png", "cube png");
  return kb;
}

function snapshot(dir: string): Record<string, string> {
  const out: Record<string, string> = {};
  const walk = (rel: string) => {
    for (const n of readdirSync(join(dir, rel))) {
      const r = rel ? `${rel}/${n}` : n;
      if (lstatSync(join(dir, r)).isDirectory()) walk(r);
      else out[r] = readFileSync(join(dir, r), "utf8");
    }
  };
  walk("");
  return out;
}
const read = (kb: string, rel: string) => readFileSync(join(kb, rel), "utf8");
const readJ = <T = Record<string, unknown>>(kb: string, rel: string) => JSON.parse(read(kb, rel)) as T;

describe("migrateChatLayout (D0468)", () => {
  it("moves each cell's chats, images and whiteboards into chat/, naming the cell; sets kbSchemaVersion 4", () => {
    const kb = v4();
    const r = migrateChatLayout(kb, { now: "2026-12-05T06:00:00.000Z", by: "test" });
    expect(r).toMatchObject({ already: false, from: 4, to: 5, chats: { "demo-cube": 1, rc_filter: 1, "test LED": 2 }, whiteboards: { rc_filter: 1, "test LED": 1 } });
    expect(readJ(kb, "_kb/kb.json")).toMatchObject({ kbSchemaVersion: 5 });

    const idx = readJ<{ schemaVersion: number; chats: Record<string, unknown>[] }>(kb, "chat/index.json");
    expect(idx.schemaVersion).toBe(3);
    // The knowledge base's own come first, unchanged; then each cell's, naming it.
    expect(idx.chats.map((c) => [c.id, c.file, c.item ?? null, c.legacy ?? null])).toEqual([
      ["transcript", "trash/transcript.jsonl", null, null],
      ["2026-12-03T03-15-37-878-quf9", "chats/2026-12-03T03-15-37-878-quf9.jsonl", null, null],
      ["2026-11-28T02-46-46-822-iz3c", "chats/2026-11-28T02-46-46-822-iz3c.jsonl", "demo-cube", null],
      ["transcript-rc-filter", "chats/transcript-rc-filter.jsonl", "rc_filter", true],
      ["2026-11-20T10-00-00-000-abcd", "chats/2026-11-20T10-00-00-000-abcd.jsonl", "test LED", null],
      ["2026-11-21T10-00-00-000-efgh", "trash/2026-11-21T10-00-00-000-efgh.jsonl", "test LED", null],
    ]);
    // The chat from before D0315 is listed as the server listed it (title from its first question, both exchanges).
    expect(idx.chats[3]).toMatchObject({ title: "what is R1?", titleBy: "question", created: "2026-11-18T01:56:18.409Z", last: "2026-11-18T02:00:00.000Z", exchanges: 2, model: "m2", by: "Ben" });
    expect(idx.chats[4]).toMatchObject({ title: "LED current", titleBy: "person" });
    expect(idx.chats[5]).toMatchObject({ trashed: { by: "Ben" } });

    // rc_filter's image name was taken at the top: it gets " (2)" and the chat line that names it says so.
    expect(read(kb, "chat/attachments/2026-11-18T01-56-18-409Z-0.png")).toBe("top png");
    expect(read(kb, "chat/attachments/2026-11-18T01-56-18-409Z-0 (2).png")).toBe("rc png");
    expect(read(kb, "chat/chats/transcript-rc-filter.jsonl")).toContain('"image":"attachments/2026-11-18T01-56-18-409Z-0 (2).png"');
    expect(read(kb, "chat/chats/transcript-rc-filter.jsonl")).toContain('"question":"and C1?"');
    // demo-cube's image kept its name, and its line is unchanged.
    expect(read(kb, "chat/attachments/2026-11-28T02-47-19-256Z-0.png")).toBe("cube png");
    expect(read(kb, "chat/chats/2026-11-28T02-46-46-822-iz3c.jsonl")).toContain('"attachments/2026-11-28T02-47-19-256Z-0.png"');
    expect(read(kb, "chat/trash/2026-11-21T10-00-00-000-efgh.jsonl")).toContain("gone");

    // Whiteboards: the design's format, the cell named; a name taken by the knowledge base's own gets " (2)".
    expect(readJ(kb, "chat/whiteboards/Idea 1.json")).toEqual({ id: "wb-idea", item: "rc_filter", name: "Idea 1", shapes: [], strokes: [] });
    expect(readJ(kb, "chat/whiteboards/Whiteboard 1 (2).json")).toMatchObject({ id: "wb-led", item: "test LED" });
    expect(readJ(kb, "chat/whiteboards/Whiteboard 1.json")).toMatchObject({ id: "wb-top", kind: "whiteboard" });

    // The old folders go when empty; what isn't ours stays, reported; the cells' indexes are kept with the backups.
    expect(existsSync(join(kb, "projects/rc_filter/rc_filter/hardware/chat"))).toBe(false);
    expect(existsSync(join(kb, "projects/rc_filter/rc_filter/hardware/whiteboards"))).toBe(false);
    expect(existsSync(join(kb, "projects/demo-cube/demo-cube/mechanical/chat"))).toBe(false);
    expect(read(kb, "projects/test LED/test LED/hardware/chat/transcript.jsonl.before-untangle-2026-11-28")).toBe("old\n");
    expect(read(kb, "projects/test LED/test LED/hardware/whiteboards/notes.txt")).toBe("mine\n");
    expect(r.left.sort()).toEqual(["projects/test LED/test LED/hardware/chat/transcript.jsonl.before-untangle-2026-11-28", "projects/test LED/test LED/hardware/whiteboards/notes.txt"]);
    expect(readJ(kb, "_kb/backups/chat-layout/test LED/test LED/hardware/chat/index.json")).toMatchObject({ schemaVersion: 2 });
    expect(existsSync(join(kb, "_kb/backups/chat-layout/demo-cube/demo-cube/mechanical/chat/index.json"))).toBe(true);
    // The design's own files are untouched; the record names every move.
    expect(existsSync(join(kb, "projects/rc_filter/rc_filter/hardware/project.json"))).toBe(true);
    expect(existsSync(join(kb, CHAT_LAYOUT_PENDING))).toBe(false);
    expect(readJ(kb, r.record!)).toMatchObject({ kind: "migration", migration: "chat-layout", from: 4, to: 5, by: "test" });

    // Nothing lost: every file that was there is somewhere (same bytes, or the cell named / an image renamed).
    expect(migrateChatLayout(kb)).toMatchObject({ already: true, to: 5 });
  });

  it("dry run writes nothing", () => {
    const kb = v4();
    const before = snapshot(kb);
    const r = migrateChatLayout(kb, { dryRun: true });
    expect(r.already).toBe(false);
    expect(r.moved.length).toBeGreaterThan(5);
    expect(snapshot(kb)).toEqual(before);
  });

  it("a run cut short is finished by the next one, with the same result", () => {
    const a = v4(), b = v4();
    const now = "2026-12-05T06:00:00.000Z";
    migrateChatLayout(a, { now, by: "test" });
    for (let k = 0; k < 20; k++) {
      const kb = v4();
      let cut = false;
      try {
        migrateChatLayout(kb, { now, by: "test", _crashAfter: k });
      } catch {
        cut = true;
      }
      if (cut) {
        expect(existsSync(join(kb, CHAT_LAYOUT_PENDING))).toBe(true);
        expect(migrateChatLayout(kb, { now: "2026-12-05T07:00:00.000Z", by: "test" }).resumed).toBe(true);
      }
      const strip = (s: Record<string, string>) => Object.fromEntries(Object.entries(s).filter(([p]) => !p.startsWith("_kb/migrations/")));
      expect(strip(snapshot(kb))).toEqual(strip(snapshot(a)));
      if (!cut) break;
    }
    void b;
  });

  it("a resumed run whose chat/index.json changed since the plan merges the cells' chats into it as it is now (review fix 8)", () => {
    const kb = v4();
    const now = "2026-12-05T06:00:00.000Z";
    // Cut short once every file has moved, before any text is written.
    const dry = migrateChatLayout(kb, { now, by: "test", dryRun: true });
    expect(() => migrateChatLayout(kb, { now, by: "test", _crashAfter: dry.moved.length })).toThrow(/cut short/);
    expect(readJ(kb, "_kb/kb.json")).toMatchObject({ kbSchemaVersion: 4 });
    // Meanwhile the server adds a chat to chat/index.json, and someone touches a moved whiteboard.
    const idx = readJ<{ schemaVersion: number; chats: { id: string }[] }>(kb, "chat/index.json");
    writeFileSync(join(kb, "chat/index.json"), j({ ...idx, chats: [...idx.chats, { id: "2026-12-05T06-30-00-000-new1", title: "new", titleBy: "question", created: now, last: now, exchanges: 1, file: "chats/2026-12-05T06-30-00-000-new1.jsonl" }] }));
    writeFileSync(join(kb, "chat/whiteboards/Idea 1.json"), j({ id: "wb-idea", name: "Idea 1", shapes: [{ id: "s" }], strokes: [] }));
    const r = migrateChatLayout(kb, { now: "2026-12-05T07:00:00.000Z", by: "test" });
    expect(r.resumed).toBe(true);
    expect(r.left.filter((l) => l.includes("changed since the plan"))).toEqual([]);
    const ids = readJ<{ chats: { id: string; item?: string }[] }>(kb, "chat/index.json").chats.map((c): [string, string | undefined] => [c.id, c.item]);
    // The knowledge base's own first (as they are now, the new one kept), then every cell's.
    expect(ids.slice(0, 3)).toEqual([["transcript", undefined], ["2026-12-03T03-15-37-878-quf9", undefined], ["2026-12-05T06-30-00-000-new1", undefined]]);
    expect(new Map(ids.slice(3))).toEqual(new Map([["2026-11-28T02-46-46-822-iz3c", "demo-cube"], ["transcript-rc-filter", "rc_filter"], ["2026-11-20T10-00-00-000-abcd", "test LED"], ["2026-11-21T10-00-00-000-efgh", "test LED"]]));
    expect(ids).toHaveLength(7);
    expect(readJ(kb, "chat/whiteboards/Idea 1.json")).toMatchObject({ id: "wb-idea", item: "rc_filter", shapes: [{ id: "s" }] });
    expect(readJ(kb, "_kb/kb.json")).toMatchObject({ kbSchemaVersion: 5 });
  });

  it("an unreadable chat/index.json is kept with the backups, not overwritten (review fix 9)", () => {
    const kb = v4();
    writeFileSync(join(kb, "chat/index.json"), "{ half written");
    const r = migrateChatLayout(kb, { now: "2026-12-05T06:00:00.000Z", by: "test" });
    expect(r.moved).toContainEqual({ from: "chat/index.json", to: "_kb/backups/chat-layout/chat/index.json", renamed: "unreadable" });
    expect(read(kb, "_kb/backups/chat-layout/chat/index.json")).toBe("{ half written");
    expect(readJ<{ chats: { item?: string }[] }>(kb, "chat/index.json").chats.map((c) => c.item).sort()).toEqual(["demo-cube", "rc_filter", "test LED", "test LED"]);
    expect(readJ(kb, "_kb/kb.json")).toMatchObject({ kbSchemaVersion: 5 });
  });

  it("leaves a knowledge base before the cell files alone, and moves one with nothing to move to version 5", () => {
    const kb = mkdtempSync(join(tmpdir(), "qixi-chat-layout-"));
    dirs.push(kb);
    mkdirSync(join(kb, "_kb"), { recursive: true });
    writeFileSync(join(kb, "_kb/kb.json"), j({ format: "zhinu-kb", kbSchemaVersion: 3 }));
    expect(migrateChatLayout(kb)).toMatchObject({ already: true, from: 3 });
    writeFileSync(join(kb, "_kb/kb.json"), j({ format: "zhinu-kb", kbSchemaVersion: 4 }));
    const r = migrateChatLayout(kb, { now: "2026-12-05T06:00:00.000Z" });
    expect(r).toMatchObject({ already: false, from: 4, to: 5, moved: [] });
    expect(readJ(kb, "_kb/kb.json")).toMatchObject({ kbSchemaVersion: 5 });
    expect(existsSync(join(kb, "chat/index.json"))).toBe(false);
    expect(migrateChatLayout(kb).already).toBe(true);
  });

  it("files a cell gains later in an old place (older code) are moved the same way", () => {
    const kb = v4();
    migrateChatLayout(kb, { now: "2026-12-05T06:00:00.000Z" });
    mkdirSync(join(kb, "projects/rc_filter/rc_filter/hardware/whiteboards"), { recursive: true });
    writeFileSync(join(kb, "projects/rc_filter/rc_filter/hardware/whiteboards/Idea 1.json"), j({ id: "wb-late", name: "Idea 1", shapes: [], strokes: [] }));
    const r = migrateChatLayout(kb, { now: "2026-12-05T08:00:00.000Z" });
    expect(r).toMatchObject({ already: false, from: 5, to: 5, whiteboards: { rc_filter: 1 } });
    expect(readJ(kb, "chat/whiteboards/Idea 1 (2).json")).toMatchObject({ id: "wb-late", item: "rc_filter" });
  });
});
