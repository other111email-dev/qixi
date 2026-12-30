/**
 * The layout window's background connectivity (batch 29 f1, D0496; review fixes): several windows' layouts all get
 * their answer, a layout that can't be read isn't cached as "no copper", and the previous revision's pieces stand in
 * for unmoved parts. (No Worker in this test: the main-thread path, the same queue.)
 */
import { type Layout, padPiecesIfKnown, padPieces as boardPadPieces } from "@zhinu/board";
import { opampBoard } from "@zhinu/board/testing";
import { describe, expect, it } from "vitest";
import { connectivityError, provisionalPieces, watchConnectivity } from "./connectivity.ts";

const settle = (db: Layout) => new Promise<void>((res) => void watchConnectivity(db, res));
const copy = (db: Layout): Layout => structuredClone(db);

describe("background connectivity (D0496)", () => {
  it("answers every window: a layout asked for while another waits is not dropped", async () => {
    const a = copy(opampBoard()), b = copy(opampBoard()), c = copy(opampBoard());
    // A starts; B (another window) and C (a third) wait; nothing replaces anything.
    await Promise.all([settle(a), settle(b), settle(c)]);
    for (const db of [a, b, c]) expect(padPiecesIfKnown(db)?.size).toBeGreaterThan(0);
  });

  it("drops a layout nobody waits for any more (an edit burst's older revision)", async () => {
    const old = copy(opampBoard()), now = copy(opampBoard()), first = copy(opampBoard());
    const p = settle(first);
    const stop = watchConnectivity(old, () => undefined);
    stop();
    await Promise.all([p, settle(now)]);
    expect(padPiecesIfKnown(now)).toBeDefined();
    expect(padPiecesIfKnown(old)).toBeUndefined();
  });

  it("a layout that can't be read: an error, not an empty map", async () => {
    const broken = { ...copy(opampBoard()), technology: undefined } as unknown as Layout;
    const warn = console.warn;
    const warned: string[] = [];
    console.warn = (m: string) => void warned.push(m);
    try {
      await settle(broken);
    } finally {
      console.warn = warn;
    }
    expect(connectivityError(broken)).toBeTruthy();
    expect(padPiecesIfKnown(broken)).toBeUndefined();
    expect(warned.join("\n")).toMatch(/connectivity failed/);
  });

  it("provisional pieces: the previous revision's, without the parts that moved", () => {
    const db = opampBoard();
    const pieces = boardPadPieces(db);
    const moved: Layout = { ...db, cells: db.cells.map((c) => (c.name === db.top ? { ...c, instances: c.instances.map((i) => (i.name === "R2" ? { ...i, at: { x: i.at.x + 1_000_000, y: i.at.y } } : i)) } : c)) };
    const p = provisionalPieces({ db, pieces }, moved)!;
    expect([...p.keys()].some((k) => k.startsWith("R2."))).toBe(false);
    expect(p.get("R1.1")).toBe(pieces.get("R1.1"));
  });
});
