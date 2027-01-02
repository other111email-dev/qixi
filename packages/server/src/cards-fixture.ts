/**
 * The cards / workstation / server-line knowledge base (Qixi Q0007, batch 27 e10), made through the command API so the
 * tests and the fixture (`node fixtures/cards/build.ts`) make it the same way:
 *
 *   projects/cards/card-a, card-b        two cards with an edge connector (J1), sold alone too
 *   projects/board-1.cell                the motherboard: a slot (J2); a table with rows "full" and "low-cost"
 *                                        (R7 not fitted, C3 = 22uF)
 *   projects/workstation.cell     a system: A1 = board-1, A2 = the slot option {card-a, card-b, none};
 *                                        rows WS-A, WS-B, WS-0
 *   projects/server-line/server.cell          another product line, linking card-a (A1)
 *
 * Made-up parts, nets and part numbers.
 */
import type { CellRow, CellOption, Methods } from "@zhinu/core";

type Call = <M extends keyof Methods>(method: M, params: Methods[M]["params"]) => Promise<Methods[M]["result"]>;

const part = (ref: string, value: string, fp = "") => `[\n${ref}\n${fp}\n${value}\n\n\n\n]\n`;
const net = (name: string, ...pins: string[]) => `(\n${name}\n${pins.join("\n")}\n)\n`;

export const CARDS_SLOT: CellOption = { id: "slot", title: "Card slot", part: "A2", choices: ["card-a", "card-b", null] };
export const WORKSTATION_ROWS: CellRow[] = [
  { row: "WS-A", partNumber: "WS-1000-A", title: "Workstation with card A", choices: { slot: "card-a" } },
  { row: "WS-B", partNumber: "WS-1000-B", title: "Workstation with card B", choices: { slot: "card-b" } },
  { row: "WS-0", partNumber: "WS-1000-0", title: "Workstation, empty slot", choices: { slot: null } },
];
export const BOARD_ROWS: CellRow[] = [
  { row: "full", partNumber: "B1-FULL", title: "Board 1, full" },
  { row: "low-cost", partNumber: "B1-LC", title: "Board 1, low cost", notFitted: ["R7"], changes: { C3: { fields: { Value: "22uF" } } } },
];

/** Cell folders (relative to the knowledge base) the scenario makes. */
export const CARDS_CELLS = {
  cardA: "projects/cards/card-a.cell",
  cardB: "projects/cards/card-b.cell",
  board1: "projects/board-1.cell",
  workstation: "projects/workstation.cell",
  server: "projects/server-line/server.cell",
} as const;
export const schematicOf = (cell: string) => `${cell}/views/schematic`;

export async function buildCardsKb(call: Call): Promise<void> {
  // Two cards: an edge connector J1 (power and a signal), a part or two.
  await call("cell.importNetlist", { name: "card-a", text: part("J1", "Edge", "Card_Edge") + part("U1", "CARD-A-ASIC", "QFN-16") + part("C1", "100nF", "C_0402") + net("VCC", "J1-1", "U1-1", "C1-1") + net("SIG", "J1-2", "U1-2") + net("GND", "J1-3", "U1-3", "C1-2") });
  await call("cell.importNetlist", { name: "card-b", text: part("J1", "Edge", "Card_Edge") + part("U1", "CARD-B-FPGA", "BGA-64") + part("C1", "100nF", "C_0402") + part("C2", "10uF", "C_0805") + net("VCC", "J1-1", "U1-1", "C1-1", "C2-1") + net("SIG", "J1-2", "U1-2") + net("GND", "J1-3", "U1-3", "C1-2", "C2-2") });
  // Both live in one project, "cards" (Q0007: a project is a home; the products link to them).
  await call("cell.move", { cell: "card-a", project: "cards" });
  await call("cell.move", { cell: "card-b", project: "cards" });
  // The motherboard: the slot J2, a power input J3, and parts that its rows change.
  await call("cell.importNetlist", { name: "board-1", text: part("J2", "Slot", "Card_Slot") + part("J3", "Power", "Barrel") + part("R6", "10k", "R_0603") + part("R7", "10k", "R_0603") + part("C3", "10uF", "C_0805") + net("VCC", "J2-1", "J3-1", "C3-1", "R6-1") + net("SIG", "J2-2", "R6-2", "R7-1") + net("GND", "J2-3", "J3-2", "C3-2", "R7-2") });
  await call("cell.setRow", { cell: "board-1", row: BOARD_ROWS[0]! });
  await call("cell.setRow", { cell: "board-1", row: BOARD_ROWS[1]! });
  // The workstation: board-1 and a card in its slot, as a system (D0114); the slot is an option.
  await call("cell.create", { name: "workstation" });
  await call("system.placeBlock", { item: schematicOf(CARDS_CELLS.board1) });
  await call("system.placeBlock", { item: schematicOf(CARDS_CELLS.cardA) });
  for (const row of WORKSTATION_ROWS) await call("cell.setRow", { cell: "workstation", row, options: [CARDS_SLOT] });
  // Another product line, linking card-a (never a copy).
  await call("cell.create", { name: "server", project: "server-line" });
  await call("system.placeBlock", { item: schematicOf(CARDS_CELLS.cardA) });
  await call("cell.open", { id: "my/workstation" });
}

/** A mounting screw's symbol: a circle, no pins (mechanical). */
const SCREW_SYMBOL = {
  libId: "Mechanical:MountingHole", fields: { Reference: "H", Value: "MountingHole" }, power: "none", unitCount: 1, pinNames: { offset: 0, hidden: false }, pinNumbersHidden: false, pins: [],
  graphics: [{ kind: "circle", center: { x: 0, y: 0 }, radius: 2.54, width: 0.254, fill: "none", unit: 0, bodyStyle: 0 }],
};

/** The screw the configs demo places four of; its own configs are its materials (the part card's Replace chips). */
export const SCREW_ROWS: CellRow[] = [
  { row: "stainless", partNumber: "M3x8-SS-ISO7380", title: "Screw M3×8, stainless", params: { material: "stainless" } },
  { row: "brass", partNumber: "M3x8-BR-ISO7380", title: "Screw M3×8, brass", params: { material: "brass" } },
  { row: "nylon", partNumber: "M3x8-NY-ISO7380", title: "Screw M3×8, nylon", params: { material: "nylon" } },
];

/**
 * BOM & configs (Qixi Q0022, batch 32 g10), on top of `buildCardsKb`: the mockup's config tree on the workstation.
 * Four screws (A3–A6, a cell with configs stainless / brass / nylon) are placed; WS-B and WS-0 are based on WS-A;
 * "low-cost" is based on WS-A (board-1 as its own low-cost config, brass screws) with a note; "post-layout" is
 * Simulation only with a models rule. Leaves the workstation open.
 */
export async function buildConfigsDemo(call: Call): Promise<void> {
  await call("cell.importNetlist", { name: "screw-m3x8", text: part("H1", "M3x8", "MountingHole_3.2mm_M3") });
  for (const row of SCREW_ROWS) await call("cell.setRow", { cell: "screw-m3x8", row });
  await call("cell.open", { id: "my/workstation" });
  // Four screws H1–H4: plain parts naming the screw cell (Zhinu_Item), not blocks (a screw has no connectors).
  const screws = ["H1", "H2", "H3", "H4"];
  const sheet = (await call("state.get", {}))!.project.rootFile;
  for (const [i, ref] of screws.entries()) {
    const r = await call("dispatch", { commands: { type: "symbol.place", args: { sheet, libSymbol: SCREW_SYMBOL, at: { x: 101.6 + 15.24 * i, y: 127 }, rotation: 0, fields: { Reference: ref, Value: "M3x8", Footprint: "MountingHole:MountingHole_3.2mm_M3", Zhinu_Item: "screw-m3x8" } } } as never, why: "BOM & configs demo: a screw" });
    await call("dispatch", { commands: { type: "symbol.setField", args: { uuid: (r as { created: string[] }).created[0]!, name: "Reference", value: ref } } as never, why: "BOM & configs demo: its designator" });
  }
  await call("cell.setRow", { cell: "workstation", row: { ...WORKSTATION_ROWS[1]!, basedOn: "WS-A" } });
  await call("cell.setRow", { cell: "workstation", row: { ...WORKSTATION_ROWS[2]!, basedOn: "WS-A" } });
  await call("cell.setRow", {
    cell: "workstation",
    row: { row: "low-cost", basedOn: "WS-A", title: "Distributor build", changes: { A1: { config: "low-cost" }, ...Object.fromEntries(screws.map((r) => [r, { config: "brass" }])) } },
    note: "Distributor build: board-1's low-cost config (R7 off, C3 22 µF) and brass screws, because the enclosure is the small one.",
  });
  await call("cell.setRow", { cell: "workstation", row: { row: "post-layout", kind: "simulation", title: "extracted layout", models: { rule: ["schematic", "electrical", "functional"], mustRunIn: "ngspice" } } });
}
