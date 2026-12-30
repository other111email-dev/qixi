/** Batch 41 z1: the windows that show one cell's table share one read of it; a changed file is read again. */
import { describe, expect, it } from "vitest";
import { cellRows, loadCellTable } from "./cell-rows.ts";
import { CELL_GONE, cellLoaded, NO_SCHEMATIC, noCellOpen, openingStatus } from "./cell-loaded.ts";

/** A connection whose cell.table answers when told to, counting the asks. */
function fakeClient() {
  const asks: { resolve(v: unknown): void }[] = [];
  const client = {
    call: (method: string) => {
      expect(method).toBe("cell.table");
      return new Promise((resolve) => asks.push({ resolve }));
    },
    on: () => () => undefined,
  };
  const table = (row: string) => ({ table: { schemaVersion: 1, columns: [], rows: [{ row }] }, findings: [] });
  return { client: client as never, asks, table };
}

describe("loadCellTable (batch 41 z1)", () => {
  it("joins a read of the same cell under way, and its entry goes when it answers", async () => {
    const { client, asks, table } = fakeClient();
    const a = loadCellTable(client, "my/amp");
    const b = loadCellTable(client, "my/amp");
    expect(asks.length).toBe(1);
    asks[0]!.resolve(table("A"));
    await Promise.all([a, b]);
    expect(cellRows.table("my/amp")?.rows[0]?.row).toBe("A");
    // Answered: the next ask reads again.
    void loadCellTable(client, "my/amp");
    expect(asks.length).toBe(2);
    asks[1]!.resolve(table("A"));
  });

  it("a read for a changed file doesn't join one that started before; another cell is its own read", async () => {
    const { client, asks, table } = fakeClient();
    const a = loadCellTable(client, "my/psu");
    const b = loadCellTable(client, "my/psu", true);
    const c = loadCellTable(client, "my/filter");
    expect(asks.length).toBe(3);
    asks[0]!.resolve(table("old"));
    asks[1]!.resolve(table("new"));
    asks[2]!.resolve(table("F"));
    await Promise.all([a, b, c]);
    expect(cellRows.table("my/filter")?.rows[0]?.row).toBe("F");
  });
});

describe("cellLoaded (side panels wait for the cell, batch 41 z1)", () => {
  const project = {} as never;
  it("is the cell asked for, with its state", () => {
    expect(cellLoaded({ designId: "a", projectId: "a", project })).toBe(true);
    expect(cellLoaded({ designId: "b", projectId: "a", project })).toBe(false); // switching: a's state still shown
    expect(cellLoaded({ designId: "a", projectId: "a", project: undefined })).toBe(false);
    expect(cellLoaded({ designId: "a", project })).toBe(true); // a page that doesn't say (kept on this device)
  });
});

describe("noCellOpen (a new server, batch 58)", () => {
  const client = {} as never;
  it("only when connected, with nothing open and nothing on its way", () => {
    expect(noCellOpen({ client, designId: "", status: "" })).toBe(true);
    expect(noCellOpen({ client, designId: "", status: "Opening…" })).toBe(false);
    expect(noCellOpen({ client, designId: "a", status: "" })).toBe(false);
    expect(noCellOpen({ client: undefined, designId: "", status: "" })).toBe(false);
  });
});

describe("openingStatus (review rb of batch 41 z1)", () => {
  it("says Opening… while the page moves, and the page's error when its open failed", () => {
    expect(openingStatus("")).toBe("Opening…");
    expect(openingStatus("Opening…")).toBe("Opening…");
    expect(openingStatus("Disconnected from the session")).toBe("Opening…");
    expect(openingStatus("Error: No design my/gone")).toBe("Error: No design my/gone");
    expect(openingStatus(CELL_GONE)).toBe(CELL_GONE);
    expect(openingStatus(NO_SCHEMATIC)).toBe(NO_SCHEMATIC);
  });
});
