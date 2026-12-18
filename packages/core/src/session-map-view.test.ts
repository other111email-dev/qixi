/**
 * The session map per app (D0254): Niulang's has no schematic boxes, add-ons that are off have no boxes,
 * one person's tabs are one box, an agent's own browser tab is the agent's, and jobs and workers (D0251)
 * show while they run.
 */
import { describe, expect, it } from "vitest";
import { buildSessionMap, type SessionFacts, SESSION_MAP_VERSION, sessionMapText } from "./session-map.ts";
import { interfU } from "./session-map-wires.fixture.ts";

const ben = { kind: "human" as const, id: "Ben" };
const ids = (f: SessionFacts, app?: "zhinu" | "niulang") => buildSessionMap(f, app ? { app } : {}).nodes.map((n) => n.id);

describe("the session map for each app (D0254)", () => {
  it("calls the server the Qixi server, version 2", () => {
    const m = buildSessionMap(interfU);
    expect(m.version).toBe(SESSION_MAP_VERSION);
    expect(SESSION_MAP_VERSION).toBe(3);
    expect(m.nodes.find((n) => n.id === "server")?.title).toBe("Qixi server");
  });

  it("Niulang's map has no Schematic, Board or KiCad export boxes, and has its mechanical items", () => {
    const f: SessionFacts = { ...interfU, addons: ["session-map", "niulang", "units"] };
    const z = ids(f, "zhinu"), n = ids(f, "niulang");
    expect(z).toEqual(expect.arrayContaining(["out:schematic", "out:board", "out:kicad"]));
    for (const id of ["out:schematic", "out:board", "out:kicad"]) expect(n).not.toContain(id);
    expect(n).toContain("out:mechanical");
    const m = buildSessionMap(f, { app: "niulang" });
    // No wire is left pointing at a box that isn't there.
    for (const e of m.edges) expect(n).toEqual(expect.arrayContaining([e.from.node, e.to.node]));
  });

  it("leaves out the boxes of add-ons that are off (unit context without the units add-on)", () => {
    const on = ids({ ...interfU, addons: ["units"] }), off = ids({ ...interfU, addons: [] });
    expect(on).toEqual(expect.arrayContaining(["proc:unit", "in:scanner"]));
    expect(off).not.toContain("proc:unit");
    expect(off).not.toContain("in:scanner");
    // Not knowing which add-ons are on (an older server, the offline page): nothing is left out.
    expect(ids(interfU)).toContain("proc:unit");
  });

  it("one person's two tabs are one box, 'Ben · 2 tabs'; the agent's own browser tab is the agent's", () => {
    const f: SessionFacts = {
      ...interfU,
      clients: [
        { connection: "t1", actor: ben, device: "browser", app: "niulang" },
        { connection: "t2", actor: ben, device: "browser", app: "niulang", status: "looking at P5" },
        { connection: "t3", actor: ben, device: "browser", app: "niulang", agentBrowser: true },
      ],
    };
    const m = buildSessionMap(f, { app: "niulang" });
    const clients = m.nodes.filter((n) => n.kind === "client");
    expect(clients.map((c) => c.title)).toEqual(["Ben · 2 tabs", "Ben's agent"]);
    expect(clients[0]).toMatchObject({ id: "client:t1", connections: ["t1", "t2"], lines: ["role: engineer", "looking at P5"] });
    expect(clients[1]).toMatchObject({ subtitle: "agent's browser tab · niulang", connections: ["t3"] });
    expect(m.people).toEqual(["Ben"]);
  });

  it("a running job and a worker are boxes right of the server (with the outputs), wired from it", () => {
    const f: SessionFacts = {
      ...interfU,
      jobs: [
        { id: "j1", kind: "ngspice", label: "simulate op", by: "Ben", startedAt: "2026-11-26T16:00:00Z", state: "running", pid: 42 },
        { id: "j2", kind: "engine", label: "pad sketch-1", worker: "engine:wasm", startedAt: "2026-11-26T16:00:01Z", state: "running", progress: { fraction: 0.5 } },
      ],
      workers: [{ name: "engine:wasm", title: "OCCT 8.0 (WebAssembly)", state: "ready", pid: 43, memory: 300 << 20, lines: ["replicad-opencascadejs 1.2.1"] }],
    };
    const m = buildSessionMap(f);
    expect(m.nodes.find((n) => n.id === "job:j1")).toMatchObject({ column: "outputs", status: "running", title: "simulate op", subtitle: "ngspice job · pid 42" });
    expect(m.nodes.find((n) => n.id === "job:j2")).toBeUndefined(); // shown in its worker's box
    const w = m.nodes.find((n) => n.id === "worker:engine:wasm")!;
    expect(w).toMatchObject({ title: "OCCT 8.0 (WebAssembly)", status: "running" });
    expect(w.lines).toEqual(["replicad-opencascadejs 1.2.1", "memory: 300 MB", "pad sketch-1: running 50%"]);
    expect(m.edges.find((e) => e.to.node === "job:j1")).toMatchObject({ from: { node: "server", port: "jobs" }, people: ["Ben"] });
    expect(sessionMapText(m)).toMatch(/simulate op \(ngspice job · pid 42\) 🖥 running/);
  });
});
