import { Board, BOARD_SCHEMA_VERSION } from "@zhinu/board";
import type { SessionClient } from "@zhinu/core";
import { describe, expect, it, vi } from "vitest";
import { cellRenamed } from "../cell-renames.ts";
import { boardViewer } from "./api.ts";
import { ensureDesignBoard } from "./design-board.ts";

const board = Board.parse({ boardSchemaVersion: BOARD_SCHEMA_VERSION, source: { format: "kicad_pcb", files: ["t.kicad_pcb"] }, outline: [], layers: [], footprints: [] });

/** A session that counts board.get calls and answers with `designId`'s board. */
function fake(designId: string) {
  const calls: string[] = [];
  const client = { call: async (m: string) => (calls.push(m), m === "layout.file" ? { designId, board, from: "kicad", files: ["t.kicad_pcb"] } : null) } as unknown as SessionClient;
  return { client, calls };
}

describe("the design's board, loaded on demand (D0197)", () => {
  it("is fetched once when asked for, and shown for that design", async () => {
    const { client, calls } = fake("d1");
    await Promise.all([ensureDesignBoard(client, "d1"), ensureDesignBoard(client, "d1")]);
    await ensureDesignBoard(client, "d1");
    expect(calls).toEqual(["layout.file"]);
    expect(boardViewer.get().designId).toBe("d1");
    expect(boardViewer.get().board?.source.files).toEqual(["t.kicad_pcb"]);
  });

  it("a session still on another design: asked again for a while, then nothing shown", async () => {
    vi.useFakeTimers();
    try {
      const { client, calls } = fake("d1");
      const done = ensureDesignBoard(client, "d2");
      await vi.advanceTimersByTimeAsync(10_000);
      await done;
      // Every answer was d1's: not shown as d2's (d1's board is let go too), and asked again next time.
      expect(calls.length).toBe(21);
      expect(boardViewer.get().board).toBeUndefined();
      const again = ensureDesignBoard(client, "d2");
      await vi.advanceTimersByTimeAsync(10_000);
      await again;
      expect(calls.length).toBe(42);
    } finally {
      vi.useRealTimers();
    }
  });

  it("a session that gets to this design a moment later: its board is shown (batch 17 item 7)", async () => {
    vi.useFakeTimers();
    try {
      let on = "d1";
      const calls: string[] = [];
      const client = { call: async (m: string) => (calls.push(m), m === "layout.file" ? { designId: on, board, from: "kicad", files: ["t.kicad_pcb"] } : null) } as unknown as SessionClient;
      const done = ensureDesignBoard(client, "d3");
      await vi.advanceTimersByTimeAsync(600);
      on = "d3";
      await vi.advanceTimersByTimeAsync(600);
      await done;
      expect(boardViewer.get().designId).toBe("d3");
      expect(calls.length).toBeLessThan(10);
    } finally {
      vi.useRealTimers();
    }
  });

  it("a cell that gets its own id while its board is on the way: the board is shown under the new id (Qixi Q0084)", async () => {
    let answer!: (v: unknown) => void;
    const client = { call: (m: string) => (m === "layout.file" ? new Promise((r) => { answer = r; }) : Promise.resolve(null)) } as unknown as SessionClient;
    const done = ensureDesignBoard(client, "fixture/d4");
    cellRenamed("fixture/d4", "d4");
    answer({ designId: "d4", board, from: "kicad", files: ["t.kicad_pcb"] });
    await done;
    expect(boardViewer.get()).toMatchObject({ designId: "d4", from: "kicad" });
    expect(boardViewer.get().board).toBeDefined();
  });

  it("nothing is asked without a session or a design", async () => {
    await ensureDesignBoard(undefined, "d1");
    const { client, calls } = fake("d1");
    await ensureDesignBoard(client, "");
    expect(calls).toEqual([]);
  });
});
