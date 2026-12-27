/** Saving a stroke opens no knowledge base (Qixi Q0107): what it finds, refuses and keeps without its index. */
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type Actor, inkSpaceKey } from "@zhinu/core";
import { indexSaveCount, openKb } from "@zhinu/kb-host";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { kbInkHandlers } from "./kb-ink.ts";

const ben: Actor = { kind: "human", id: "Ben" };
let root = "", looks = 0;
let ink: ReturnType<typeof kbInkHandlers>;
const space = (x: number, item = "box") => ({ type: "view" as const, item, camera: { position: [x, 0, 100] as [number, number, number], target: [0, 0, 0] as [number, number, number], up: [0, 0, 1] as [number, number, number], fov: 40 }, size: [800, 600] as [number, number] });
const stroke = (id: string, x = 1) => ({ id, points: [{ x, y: 2 }, { x: 30, y: 40 }], width: 3, color: "red", tool: "pen" as const });
const put = (x: number, id: string, more: object = {}, at = 1) => ink["kb.ink.put"]({ space: inkSpaceKey(space(x)), ink: { space: space(x), strokes: [stroke(id, at)] }, ...more } as never, ben);
const get = async (x: number) => (await ink["kb.ink.get"]({ space: inkSpaceKey(space(x)) }, ben)).ink.flatMap((m) => m.strokes.map((s) => s.id));
const files = () => readdirSync(join(root, "chat/ink")).filter((f) => f.endsWith(".json"));
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "zhinu-kb-ink-"));
  mkdirSync(join(root, "_kb"));
  writeFileSync(join(root, "_kb/kb.json"), JSON.stringify({ format: "zhinu-kb", kbSchemaVersion: 21, name: "t" }));
  mkdirSync(join(root, "projects/p/box"), { recursive: true });
  writeFileSync(join(root, "projects/p/box/README.md"), "---\nid: box\nkind: cell\nname: box\ntitle: Box\n---\n");
  looks = 0;
  ink = kbInkHandlers(() => root, async (r) => (looks++, (await openKb(r, { save: false })).index.nodes));
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

describe("ink in the knowledge base, saved on its own", () => {
  it("strokes from many views look in the index once and never save it; each reads back at once", async () => {
    const saves = indexSaveCount();
    for (let i = 0; i < 5; i++) {
      await put(i, `s${i}`);
      expect(await get(i)).toEqual([`s${i}`]);
    }
    expect(looks).toBe(1);
    expect(indexSaveCount()).toBe(saves);
    expect(files()).toHaveLength(5);
  });

  it("strokes at the same moment in one place are all kept, and the same one sent twice is kept once", async () => {
    await Promise.all(["a", "b", "c", "d"].map((id) => put(0, id)));
    expect((await get(0)).sort()).toEqual(["a", "b", "c", "d"]);
    const first = await put(1, "x"), again = await put(1, "x");
    expect(again.id).toBe(first.id);
    expect(await get(1)).toEqual(["x"]);
    // An agent may call each of its drawings "s1": another drawing under the same id is another mark.
    const agent: Actor = { kind: "agent", model: "m", provider: "p" } as Actor;
    const by = (at: number) => ink["kb.ink.put"]({ space: inkSpaceKey(space(2)), ink: { space: space(2), strokes: [stroke("s1", at)] } } as never, agent);
    expect((await by(9)).id).not.toBe((await by(1)).id);
    expect(await get(2)).toEqual(["s1", "s1"]);
  });

  it("sent again after a lost answer, a stroke is the mark there is, as it is now: kept flat, or where its face went", async () => {
    const at = (kind: "surface" | "flat", x = 1) => put(0, "x", { ink: { space: space(0), strokes: [stroke("x", x)], world: [{ stroke: "x", kind, points: kind === "flat" ? [] : [[x, 0, 10], [2, 0, 10]], words: "" }] } });
    const marks = async () => (await ink["kb.ink.get"]({ space: inkSpaceKey(space(0)) }, ben)).ink;
    const first = await at("surface"), [was] = await marks();
    await ink["kb.ink.through"]({ space: inkSpaceKey(space(0)), marks: [first.id], strokes: ["x"], on: true }, ben);
    expect((await at("surface", 5)).id).toBe(first.id);
    expect(await marks()).toMatchObject([{ id: first.id, by: "Ben", at: was!.at, strokes: [{ points: [{ x: 5, y: 2 }, { x: 30, y: 40 }] }], world: [{ points: [[5, 0, 10], [2, 0, 10]], through: { by: "Ben" } }] }]);
    expect((await at("flat")).id).toBe(first.id);
    expect((await marks()).map((m) => m.world![0]!.kind)).toEqual(["flat"]);
    // Somebody else's stroke with that id is theirs.
    await ink["kb.ink.put"]({ space: inkSpaceKey(space(0)), ink: { space: space(0), strokes: [stroke("x")] } } as never, { kind: "human", id: "Ann" });
    expect((await marks()).map((m) => m.by)).toEqual(["Ben", "Ann"]);
  });

  it("a file changed by hand during a save keeps both", async () => {
    await put(0, "a");
    const path = join(root, "chat/ink", files()[0]!);
    const saving = put(0, "b");
    const hand = JSON.parse(readFileSync(path, "utf8")) as { marks: { id: string; strokes: { id: string }[] }[] };
    hand.marks.push({ ...hand.marks[0]!, id: "hand", strokes: [{ ...hand.marks[0]!.strokes[0]!, id: "h" }] });
    writeFileSync(path, JSON.stringify(hand, null, 2));
    await saving;
    expect((await get(0)).sort()).toEqual(["a", "b", "h"]);
  });

  it("an item that isn't there is refused, one that was just made is found", async () => {
    const s = space(0, "lid"), to = { space: inkSpaceKey(s), ink: { space: s, strokes: [stroke("a")] } } as never;
    await expect(ink["kb.ink.put"](to, ben)).rejects.toThrow('No item "lid"');
    mkdirSync(join(root, "projects/p/lid"));
    writeFileSync(join(root, "projects/p/lid/README.md"), "---\nid: lid\nkind: cell\nname: lid\ntitle: Lid\n---\n");
    await ink["kb.ink.put"](to, ben);
    expect(files()).toHaveLength(1);
  });

  it("finds a place's file under another name, or in another folder, and writes there", async () => {
    await put(0, "a");
    const [name] = files();
    renameSync(join(root, "chat/ink", name!), join(root, "chat/ink", `my-notes-${name!.slice(-11)}`));
    await put(0, "b");
    expect(files()).toHaveLength(1);
    mkdirSync(join(root, "projects/p/ink"));
    renameSync(join(root, "chat/ink", files()[0]!), join(root, "projects/p/ink/moved.json"));
    ink = kbInkHandlers(() => root, async (r) => (await openKb(r, { save: false })).index.nodes);
    await put(0, "c");
    expect(await get(0)).toEqual(["a", "b", "c"]);
    expect(files()).toEqual([]);
    expect(existsSync(join(root, "projects/p/ink/moved.json"))).toBe(true);
  });
});
