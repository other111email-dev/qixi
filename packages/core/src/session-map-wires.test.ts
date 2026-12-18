/** Session map wires as curves (D0160): round boxes, no shared runs, forks at ports. */
import { describe, expect, it } from "vitest";
import { buildSessionMap, layoutSessionMap, type SessionFacts } from "./session-map.ts";
import { type MapPoint, type MapWire, placeSessionMap, wireSessionMap } from "./session-map-route.ts";
import { interfU } from "./session-map-wires.fixture.ts";

const busy: SessionFacts = {
  ...interfU,
  clients: [
    ...interfU.clients,
    { connection: "c3", actor: { kind: "human", id: "Tia" }, device: "phone" },
    { connection: "c4", actor: { kind: "agent", id: "qwen", model: "qwen3-coder", provider: "ollama (local)", onBehalfOf: "Tia" }, device: "mcp", app: "claude-code" },
  ],
  chat: { provider: "anthropic", model: "claude-opus-5-5", anthropicHost: "api.anthropic.com", conversations: [{ person: "Ben", running: false }] },
  unit: { localFile: "/tmp/units.json", mes: { enabled: true, url: "https://mes.example.com" } },
};

/** Layout workers (DRC, pour, route, fab) and a running ngspice job (D0251): the server's wires to them crossed their own boxes once (batch-12 merge). */
const working: SessionFacts = {
  ...interfU,
  workers: ["drc", "pour", "route", "fab"].map((name, i) => ({ name, title: name, state: "ready" as const, pid: 100 + i })),
  jobs: [{ id: "j1", kind: "ngspice", label: "simulate op", by: "Ben", startedAt: "2026-11-26T16:00:00Z", state: "running", pid: 42 }],
};

/** Distance from a point to a polyline. */
function distTo(p: MapPoint, pts: MapPoint[]): number {
  let best = Infinity;
  for (let k = 1; k < pts.length; k++) {
    const a = pts[k - 1]!, b = pts[k]!;
    const dx = b.x - a.x, dy = b.y - a.y, l = dx * dx + dy * dy;
    const t = l ? Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / l)) : 0;
    best = Math.min(best, Math.hypot(p.x - a.x - t * dx, p.y - a.y - t * dy));
  }
  return best;
}

/**
 * The longest stretch (px) along which wire `u` runs within 1 px of wire `v`, away from the ports
 * they share. Two lines crossing at θ stay within 1 px for 2/sin θ px: under 12 px is a crossing
 * (at more than ~10°), not a run together.
 */
function together(u: MapWire, v: MapWire): number {
  const ends = [v.samples[0]!, v.samples.at(-1)!].filter((e) => [u.samples[0]!, u.samples.at(-1)!].some((f) => f.x === e.x && f.y === e.y));
  // Finer than the wire's own samples: 4 points per sample step.
  const pts: MapPoint[] = [];
  for (let k = 1; k < u.samples.length; k++) for (let i = 0; i < 4; i++) {
    const a = u.samples[k - 1]!, b = u.samples[k]!;
    pts.push({ x: a.x + ((b.x - a.x) * i) / 4, y: a.y + ((b.y - a.y) * i) / 4 });
  }
  let run = 0, best = 0, was = false;
  for (let k = 1; k < pts.length; k++) {
    const p = pts[k]!;
    const close = !ends.some((e) => Math.hypot(p.x - e.x, p.y - e.y) < 24) && distTo(p, v.samples) < 1;
    if (close && was) best = Math.max(best, (run += Math.hypot(p.x - pts[k - 1]!.x, p.y - pts[k - 1]!.y)));
    if (!close) run = 0;
    was = close;
  }
  return best;
}

describe("session map wires as curves (D0160)", () => {
  for (const [name, facts] of [["interf_u (Ben, 2026-11-21)", interfU], ["a busy", busy], ["a working", working]] as const) {
    describe(`${name} session`, () => {
      const map = buildSessionMap(facts);
      const layout = placeSessionMap(map);
      const wires = wireSessionMap(map, layout);

      it("every wire is drawn from port to port, leaving and arriving to the right", () => {
        expect(Object.keys(wires).length).toBe(map.edges.length);
        for (const e of map.edges) {
          const w = wires[e.id]!;
          expect(w.samples[0]).toEqual(layout.ports[`${e.from.node}.${e.from.port}`]);
          expect(w.samples.at(-1)).toEqual(layout.ports[`${e.to.node}.${e.to.port}`]);
          expect(w.d).toMatch(/^M [\d.-]+ [\d.-]+( C [\d.\s-]+)+$/);
          // Out of the right of its source and into the left of its target.
          expect(w.cubics[0]![1].x).toBeGreaterThan(w.cubics[0]![0].x);
          expect(w.cubics.at(-1)![2].x).toBeLessThan(w.cubics.at(-1)![3].x);
        }
      });

      it("no wire under a box", () => {
        for (const e of map.edges) {
          const w = wires[e.id]!;
          expect(w.crossings, e.id).toEqual([]);
          for (const [id, b] of Object.entries(layout.boxes)) {
            const g = id === e.from.node || id === e.to.node ? 0 : 2;
            const under = w.samples.filter((p) => p.x > b.x - g && p.x < b.x + b.w + g && p.y > b.y - g && p.y < b.y + b.h + g);
            expect(under, `${e.id} under ${id}`).toEqual([]);
          }
        }
      });

      it("no two wires share a run (Ben: \"blue and yellow travel vertically on same path for a segment\")", () => {
        const ids = Object.keys(wires);
        for (const u of ids) for (const v of ids) if (u !== v) expect(together(wires[u]!, wires[v]!), `${u} along ${v}`).toBeLessThan(12);
      });

      it("wires from one port fork at the port, each at its own angle; so do wires meeting at one", () => {
        let forks = 0;
        for (const [side, key] of [["leave", (e: (typeof map.edges)[number]) => `${e.from.node}.${e.from.port}`], ["arrive", (e: (typeof map.edges)[number]) => `${e.to.node}.${e.to.port}`]] as const) {
          const at = new Map<string, string[]>();
          for (const e of map.edges) at.set(key(e), [...(at.get(key(e)) ?? []), e.id]);
          for (const [port, es] of at) {
            if (es.length < 2) continue;
            forks++;
            // The direction each one actually takes at the port.
            const dirs = es.map((id) => {
              const c = wires[id]!.cubics;
              const [p, q] = side === "leave" ? [c[0]![0], c[0]![1]] : [c.at(-1)![2], c.at(-1)![3]];
              return Math.atan2(q.y - p.y, q.x - p.x);
            }).sort((a, b) => a - b);
            for (let k = 1; k < dirs.length; k++) expect(dirs[k]! - dirs[k - 1]!, `${side} ${port}`).toBeGreaterThan((10 * Math.PI) / 180);
          }
        }
        expect(forks).toBeGreaterThan(2);
      });
    });
  }

  it("a plain wire between neighbouring columns is the ComfyUI curve: horizontal ends, reach half the distance, at least 40 px", () => {
    const map = buildSessionMap(interfU);
    const layout = placeSessionMap(map);
    const w = wireSessionMap(map, layout)["in:mic.out->proc:whisper.audio"]!;
    expect(w.anchors).toHaveLength(2);
    const [p, c1, c2, q] = w.cubics[0]!;
    expect(c1.y).toBe(p.y);
    expect(c2.y).toBe(q.y);
    expect(c1.x - p.x).toBe(Math.max(40, (q.x - p.x) / 2));
  });

  it("the ink picture bends round Ink description to the chat model's image input (Ben, 2026-11-20)", () => {
    const map = buildSessionMap(interfU);
    const layout = placeSessionMap(map);
    const w = wireSessionMap(map, layout)["in:ink.picture->model:chat.image"]!;
    expect(w.anchors.length).toBeGreaterThan(2);
    const ink = layout.boxes["proc:ink"]!;
    expect(w.samples.some((p) => p.x > ink.x && p.x < ink.x + ink.w && p.y > ink.y && p.y < ink.y + ink.h)).toBe(false);
  });

  it("a box dragged onto a port: the wire still ends there, and says which box it crosses", () => {
    const map = buildSessionMap(interfU);
    const base = layoutSessionMap(map);
    const port = base.ports["model:chat.image"]!, chat = base.boxes["model:chat"]!;
    const layout = placeSessionMap(map, { "proc:whisper": { x: port.x - 100, y: port.y - 60 }, "model:chat": { x: chat.x, y: chat.y } });
    const w = wireSessionMap(map, layout)["in:ink.picture->model:chat.image"]!;
    expect(w.samples.at(-1)).toEqual(port);
    expect(w.crossings.length).toBeGreaterThan(0);
    expect(w.crossings.every((c) => c.node === "proc:whisper")).toBe(true);
  });
});
