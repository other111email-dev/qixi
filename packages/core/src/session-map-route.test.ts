/** Session map layout you can drag, and wires that go around boxes (D0150). */
import { describe, expect, it } from "vitest";
import { buildSessionMap, layoutSessionMap, type SessionFacts } from "./session-map.ts";
import { crossings, placeSessionMap, roundedPath, routeSessionMap, simplifyRoute } from "./session-map-route.ts";

/** Ben's session on 2026-11-20: his desktop app, Claude Opus as the chat model, no voice set up. */
const ben: SessionFacts = {
  at: "2026-11-20T20:00:00Z",
  server: { localOnly: true },
  clients: [{ connection: "c1", actor: { kind: "human", id: "Ben" }, device: "desktop" }],
  chat: { provider: "anthropic", model: "claude-opus-5-5", anthropicHost: "api.anthropic.com", conversations: [{ person: "Ben", running: false }] },
  voice: { configured: false, available: false, running: false },
  unit: {},
  design: { id: "fixture/rc_filter", name: "rc_filter" },
  board: null,
  kicadCli: { installed: true },
};
/** A busier one: two people, a phone, an MCP agent on a local model. */
const busy: SessionFacts = {
  ...ben,
  clients: [
    ...ben.clients,
    { connection: "c2", actor: { kind: "human", id: "Tia" }, device: "phone" },
    { connection: "c3", actor: { kind: "agent", id: "qwen", model: "qwen3-coder", provider: "ollama (local)", onBehalfOf: "Tia" }, device: "mcp", app: "claude-code" },
  ],
  voice: { configured: true, available: true, running: true, model: "small" },
  unit: { localFile: "/tmp/units.json", mes: { enabled: true, url: "https://mes.example.com" } },
};

const strictlyInside = (p: { x: number; y: number }, b: { x: number; y: number; w: number; h: number }) => p.x > b.x && p.x < b.x + b.w && p.y > b.y && p.y < b.y + b.h;

describe("session map routing (D0150)", () => {
  for (const [name, facts] of [["Ben's", ben], ["a busy", busy]] as const) {
    it(`no wire passes under a box in ${name} default layout`, () => {
      const map = buildSessionMap(facts);
      const layout = placeSessionMap(map);
      const routes = routeSessionMap(map, layout);
      expect(Object.keys(routes).length).toBe(map.edges.length);
      for (const e of map.edges) {
        const r = routes[e.id]!;
        expect(r.crossings, e.id).toEqual([]);
        // Starts and ends on its ports, all straight runs.
        expect(r.points[0]).toEqual(layout.ports[`${e.from.node}.${e.from.port}`]);
        expect(r.points.at(-1)).toEqual(layout.ports[`${e.to.node}.${e.to.port}`]);
        for (let k = 1; k < r.points.length; k++) expect(r.points[k]!.x === r.points[k - 1]!.x || r.points[k]!.y === r.points[k - 1]!.y).toBe(true);
        // No corner inside any box.
        for (const p of r.points) for (const b of Object.values(layout.boxes)) expect(strictlyInside(p, b), `${e.id} corner in a box`).toBe(false);
      }
    });
  }

  it("the ink picture goes around Ink description to the chat model's image input (Ben, 2026-11-20)", () => {
    const map = buildSessionMap(ben);
    const layout = placeSessionMap(map);
    const r = routeSessionMap(map, layout)["in:ink.picture->model:chat.image"]!;
    expect(r).toBeDefined();
    const ink = layout.boxes["proc:ink"]!;
    // Every run keeps out of the box (and its margin isn't entered across the box).
    for (let k = 1; k < r.points.length; k++) {
      const p = r.points[k - 1]!, q = r.points[k]!;
      const mid = { x: (p.x + q.x) / 2, y: (p.y + q.y) / 2 };
      expect(strictlyInside(mid, ink)).toBe(false);
    }
    expect(r.crossings).toEqual([]);
  });

  it("a dragged node keeps its place; its ports and wires follow", () => {
    const map = buildSessionMap(ben);
    const base = layoutSessionMap(map);
    const at = { x: base.boxes["proc:ink"]!.x + 40, y: base.boxes["proc:ink"]!.y + 500 };
    const layout = placeSessionMap(map, { "proc:ink": at, "gone:node": { x: 0, y: 0 } });
    expect(layout.boxes["proc:ink"]).toMatchObject(at);
    expect(layout.ports["proc:ink.strokes"]).toEqual({ x: at.x, y: expect.any(Number) });
    const r = routeSessionMap(map, layout)["in:ink.strokes->proc:ink.strokes"]!;
    expect(r.points.at(-1)).toEqual(layout.ports["proc:ink.strokes"]);
    expect(layout.height).toBeGreaterThan(base.height);
  });

  it("a node that isn't dragged goes to a free spot instead of under a dragged one", () => {
    const map = buildSessionMap(ben);
    const base = layoutSessionMap(map);
    // Ink description dragged onto Whisper's place: Whisper moves out of the way.
    const w = base.boxes["proc:whisper"]!;
    const layout = placeSessionMap(map, { "proc:ink": { x: w.x, y: w.y } });
    const boxes = Object.values(layout.boxes);
    for (let i = 0; i < boxes.length; i++) for (let j = i + 1; j < boxes.length; j++) {
      const a = boxes[i]!, b = boxes[j]!;
      expect(a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h).toBe(false);
    }
    expect(layout.boxes["proc:ink"]).toMatchObject({ x: w.x, y: w.y });
  });

  it("when a box sits on a wire's port there's no way round: the wire crosses it and says where", () => {
    const map = buildSessionMap(ben);
    const base = layoutSessionMap(map);
    const port = base.ports["model:chat.image"]!;
    // Whisper dragged right over the chat model's inputs (the chat model dragged too, so it stays put).
    const chat = base.boxes["model:chat"]!;
    const layout = placeSessionMap(map, { "proc:whisper": { x: port.x - 100, y: port.y - 60 }, "model:chat": { x: chat.x, y: chat.y } });
    const r = routeSessionMap(map, layout)["in:ink.picture->model:chat.image"]!;
    expect(r.crossings.length).toBeGreaterThan(0);
    expect(r.crossings.every((c) => c.node === "proc:whisper")).toBe(true);
    // It enters through the box's border and ends at the covered port.
    const b = layout.boxes["proc:whisper"]!;
    const onBorder = (p: { x: number; y: number }) => p.x === b.x || p.x === b.x + b.w || p.y === b.y || p.y === b.y + b.h;
    expect(onBorder(r.crossings[0]!.a)).toBe(true);
    expect(r.crossings.at(-1)!.b).toEqual(port);
  });

  it("helpers: straight runs merge, crossings ignore the border, corners round", () => {
    expect(simplifyRoute([{ x: 0, y: 0 }, { x: 5, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 5 }])).toEqual([{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 5 }]);
    const box = { id: "b", x: 10, y: 10, w: 10, h: 10 };
    expect(crossings([{ x: 0, y: 10 }, { x: 30, y: 10 }], [box])).toEqual([]);
    expect(crossings([{ x: 0, y: 15 }, { x: 30, y: 15 }], [box])).toEqual([{ node: "b", a: { x: 10, y: 15 }, b: { x: 20, y: 15 } }]);
    expect(roundedPath([{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 10 }])).toBe("M 0 0 L 5 0 Q 10 0 10 5 L 10 10");
  });
});
