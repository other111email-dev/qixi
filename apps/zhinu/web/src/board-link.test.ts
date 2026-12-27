import { Board, BOARD_SCHEMA_VERSION, type BoardKey } from "@zhinu/board";
import { Engine, type Events, pinLocation, type ProbeMarker, type Project } from "@zhinu/core";
import { describe, expect, it } from "vitest";
import { boardKeysFor, type BoardViewerApi, connectBoard, schematicSelection } from "./board-link.ts";

const R = {
  libId: "Device:R", fields: {}, power: "none" as const, unitCount: 1, graphics: [], pinNames: { offset: 0, hidden: false }, pinNumbersHidden: false,
  pins: [["1", 3.81], ["2", -3.81]].map(([n, y]) => ({ number: n as string, name: "", type: "passive" as const, at: { x: 0, y: y as number }, angle: 0, length: 1, hidden: false, nameSize: 1.27, numberSize: 1.27, unit: 0, bodyStyle: 0 })),
};
const sym = (uuid: string, ref: string, x: number) => ({ uuid, libId: "Device:R", at: { x, y: 10 }, rotation: 0 as const, mirror: null, unit: 1, bodyStyle: 1, fields: { Reference: ref }, fieldStyles: {}, inBom: true, onBoard: true, dnp: false, fieldsAutoplaced: false, annotations: [{ path: "/root", reference: ref, unit: 1 }] });
function project(): Project {
  const p: Project = {
    schemaVersion: 30, name: "t", rootFile: "r.kicad_sch", warnings: [], provenance: {}, overlays: {}, walkthroughs: {}, knowledge: {}, groups: {}, proposals: {}, comments: {}, sketches: {},
    sheets: { "r.kicad_sch": { file: "r.kicad_sch", uuid: "root", libSymbols: { "Device:R": R }, symbols: [sym("r1", "R1", 10), sym("r2", "R2", 20)], wires: [], junctions: [], noConnects: [], labels: [], sheets: [], buses: [], busEntries: [], busAliases: {}, notes: [], paper: { x: 297, y: 210 } } },
  };
  p.sheets["r.kicad_sch"]!.wires.push({ uuid: "w1", a: pinLocation(p, "R1", "2")!.at, b: pinLocation(p, "R2", "2")!.at });
  return p;
}
const pad = (number: string, net: string, x: number) => ({ number, net, kind: "smd", shape: "rect", at: { x, y: 0 }, size: { w: 1, h: 1 }, layers: ["F.Cu"] });
const board = Board.parse({
  boardSchemaVersion: BOARD_SCHEMA_VERSION, source: { format: "kicad_pcb", files: ["t.kicad_pcb"] }, outline: [], layers: [],
  footprints: [
    { id: "r1", refdes: "R1", at: { x: 0, y: 0 }, side: "top", pads: [pad("1", "A", 0), pad("2", "M", 2)] },
    { id: "r2", refdes: "R2", at: { x: 5, y: 0 }, side: "top", pads: [pad("1", "B", 5), pad("2", "M", 7)] },
  ],
});

/** A session client stand-in: selection.set is echoed as a "selection" event, as the server does. */
function fakeClient() {
  const handlers = new Map<string, ((d: unknown) => void)[]>();
  const sent: unknown[] = [];
  const emit = (e: string, d: unknown) => (handlers.get(e) ?? []).forEach((h) => h(d));
  const waiting: (() => void)[] = [];
  return {
    sent,
    emit,
    /** Hold each selection's event and answer back until `answer()`. */
    late: false,
    answer() {
      for (const w of waiting.splice(0)) w();
    },
    on<E extends keyof Events>(e: E, fn: (d: Events[E]) => void) {
      handlers.set(e, [...(handlers.get(e) ?? []), fn as (d: unknown) => void]);
      return () => undefined;
    },
    async call(_m: "selection.set", params: { origin: "schematic" | "board"; anchors: unknown[]; board: BoardKey[] }) {
      sent.push(params);
      const echo = () => emit("selection", params.anchors.length || params.board.length ? { ...params, connection: "c", by: { kind: "human", id: "Ben" }, at: "t" } : null);
      if (this.late) await new Promise<void>((ok) => waiting.push(() => (echo(), ok())));
      else echo();
      return null;
    },
  };
}

function fakeViewer() {
  const v = { highlighted: [] as BoardKey[], markers: [] as ProbeMarker[], pick: (_k: BoardKey[]) => {} };
  const api: BoardViewerApi = {
    highlight: (k) => void (v.highlighted = k),
    onPick: (fn) => ((v.pick = fn), () => undefined),
    setMarkers: (m) => void (v.markers = m),
    side: () => "top",
  };
  return { v, api };
}

describe("board viewer link (D0067)", () => {
  it("syncs selections both ways and places probe markers", async () => {
    let n = 0;
    const e = new Engine(project(), { now: () => "t", newId: () => `id-${++n}` });
    const client = fakeClient();
    const { v, api } = fakeViewer();
    const off = connectBoard({ viewer: api, board, client, project: () => e.state });

    // Schematic → board: R2 selected, its footprint lights up on the board.
    await schematicSelection(client, e.state, [{ type: "symbol", id: "r2", path: "/root" }]);
    expect(v.highlighted).toEqual([{ type: "footprint", refdes: "R2" }]);

    // Board → schematic: a pad picked becomes its pin.
    v.pick([{ type: "pad", key: "R1.2" }]);
    expect(client.sent.at(-1)).toMatchObject({ origin: "board", anchors: [{ type: "pin", id: "r1", pin: "2", path: "/root" }] });

    e.dispatch({ kind: "human", id: "Ben" }, { type: "probe.show", args: { red: { anchor: { type: "pin", id: "r2", pin: "1", path: "/root" } }, instrument: "dc_volts", expected: { value: 5, unit: "V" } } });
    client.emit("txn", {});
    await new Promise((r) => setTimeout(r, 1));
    expect(v.markers).toMatchObject([{ polarity: "red", padKey: "R2.1", label: "DC V 5 V" }]);

    // A pick's own echo comes back late: what was shown since stays (batch 46 item 1).
    client.late = true;
    v.pick([{ type: "pad", key: "R1.2" }]);
    api.highlight([{ type: "footprint", refdes: "R2" }]);
    client.answer();
    expect(v.highlighted).toEqual([{ type: "footprint", refdes: "R2" }]);
    await new Promise((r) => setTimeout(r, 1));
    // Once it is answered, the session's selections are followed again.
    client.late = false;
    await schematicSelection(client, e.state, [{ type: "symbol", id: "r1", path: "/root" }]);
    expect(v.highlighted).toEqual([{ type: "footprint", refdes: "R1" }]);

    off();
    expect(boardKeysFor(e.state, [{ type: "symbol", id: "r1" }])).toEqual([]);
  });
});
