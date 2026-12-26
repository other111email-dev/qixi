/**
 * Niulang as an add-on of Zhinü's session (Niulang D0017, Zhinü D0225): the batch-8 demo knowledge base as
 * the session's workspace, Niulang's commands as `niulang.*` with `by` from the caller, its tools in the
 * agent's list only while the add-on is on.
 */
import { knowledgeTextAt } from "@zhinu/kb-host";
import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { formatDrills, type NiulangSessionMethods } from "@niulang/core";
import { type Actor, connectSession, type Methods } from "@zhinu/core";
import { serve } from "@zhinu/server";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildFixture, ECC83_PCB } from "./fixture.ts";
import { NIULANG_ADDON_ID, niulangAddon } from "./session-addon.ts";
process.env.ZHINU_AGENT_EDITS = "propose"; // written for Manual mode (D0041); Auto, the default since D0380, has its own tests

const ben: Actor = { kind: "human", id: "Ben" };
const agent: Actor = { kind: "agent", id: "chat-1", model: "qwen3-coder-30b", provider: "ollama (local)", onBehalfOf: "Ben" };

const listen = async (kb: string, features: string) => {
  process.env.ZHINU_FEATURES = features;
  const http: Server = await serve(0, {}, { workspace: kb, addons: [niulangAddon()] });
  return { http, url: `ws://127.0.0.1:${(http.address() as AddressInfo).port}/rpc` };
};
const join_ = (url: string, a: Actor) => connectSession<Methods & NiulangSessionMethods>(url, a, WebSocket as never);

describe.skipIf(!existsSync(ECC83_PCB))("Niulang in Zhinü's session", () => {
  let dir: string;
  let kb: string;
  const servers: Server[] = [];
  beforeAll(async () => {
    process.env.NIULANG_FEATURES = "zhinu-link";
    process.env.ZHINU_CONFIG_DIR = mkdtempSync(join(tmpdir(), "niulang-cfg-"));
    dir = mkdtempSync(join(tmpdir(), "niulang-session-"));
    kb = join(dir, "ecc83-kb");
    await buildFixture(kb, { kicadCli: false });
  }, 60_000);
  afterAll(() => {
    for (const s of servers) s.close();
    delete process.env.ZHINU_FEATURES;
    rmSync(dir, { recursive: true, force: true });
  });

  it("answers the fit check and across with no by, and records interfaces as the caller", async () => {
    const { http, url } = await listen(kb, NIULANG_ADDON_ID);
    servers.push(http);
    const b = await join_(url, ben);
    const bad = await b.call("niulang.fit.check", { assembly: "ecc83-in-bad-enclosure" });
    expect(bad.findings.filter((f) => f.level === "fail").map((f) => f.text)).toEqual([
      "P6 on Standoff 3 of ECC83 enclosure (bad): 0.60 mm off the standoff's axis, tolerance 0.20 mm (0.40 mm too far).",
      "U1 (56.0 mm tall, from a height-mm claim) goes 3.60 mm into Lid inner face of ECC83 enclosure (bad): it needs 3.60 mm more room.",
    ]);
    expect((await b.call("niulang.across", { assembly: "ecc83-in-enclosure", subject: "P5" })).text).toMatch(/P5/);

    // A write by an agent: provenance is the agent's, on behalf of its person, whatever `by` says.
    const g = await join_(url, agent);
    // The cell's knowledge.jsonl (Qixi Q0012): one node per line, provenance on it as `prov`.
    const file = join(kb, "projects", "ecc83-pp", "ecc83-in-bad-enclosure", "knowledge", "knowledge.jsonl");
    const byId = (t: string) => Object.fromEntries(t.trim().split("\n").map((l) => JSON.parse(l) as Record<string, unknown>).filter((l) => l.id).map((l) => [l.id as string, l]));
    const { id: _id, kind: _kind, about: _about, prov: _prov, ...p8 } = byId(knowledgeTextAt(file))["if-ecc83-in-bad-enclosure-p8"]!;
    const kept = await g.call("niulang.interface.add", { assembly: "ecc83-in-bad-enclosure", interface: p8 as never, by: "Mallory" });
    const node = byId(knowledgeTextAt(file))[kept.id]! as { prov: Record<string, unknown> };
    expect(node.prov).toMatchObject({ origin: "ai", by: "qwen3-coder-30b", for: "Ben" });
    expect(knowledgeTextAt(file)).not.toContain("Mallory");

    // The agent's tools: Niulang's are there, each runs its niulang.* method as the caller.
    const tools = await g.call("addons.tools", {});
    expect(tools.tools.map((t) => t.name)).toEqual(expect.arrayContaining(["niulang_fit", "niulang_across", "niulang_cells"]));
    // The fit tools belong to Niulang's zhinu-link add-on inside the session (Niulang D0048), the rest to Niulang.
    expect(Object.fromEntries(tools.tools.filter((t) => ["niulang_fit", "niulang_cells"].includes(t.name)).map((t) => [t.name, t.module]))).toEqual({ niulang_fit: "niulang-zhinu-link", niulang_cells: NIULANG_ADDON_ID });
    expect(tools.prompts[0]!.text).toMatch(/mechanical cells/);
    const r = await g.call("addons.tool.run", { name: "niulang_fit", args: { assembly: "ecc83-in-bad-enclosure" } });
    expect(r.isError).toBe(false);
    expect(r.text).toContain("0.60 mm off");

    // No design open: the explorer lists the knowledge base.
    const files = await b.call("files.list", {});
    expect(files.kb?.files.map((f) => f.path)).toContain("projects/ecc83-pp/ecc83-enclosure/views/3d/3d.jsonl");
    expect(files.kb?.files.find((f) => f.path === "projects/ecc83-pp/ecc83-enclosure/views/3d/3d.jsonl")?.addon).toMatchObject({ id: NIULANG_ADDON_ID, on: true });
    b.close();
    g.close();
  });

  it("counts the board's holes by kind and size, as kicad-cli's drill files do (Niulang D0026)", async () => {
    const { http, url } = await listen(kb, NIULANG_ADDON_ID);
    servers.push(http);
    const g = await join_(url, agent);
    const v = await g.call("niulang.item.get", { item: "ecc83-pp" });
    // KiCad's ecc83 demo: 4 plated M3 mounting holes (MountingHole_3.2mm_M3_DIN965_Pad), 29 plated pad holes, no NPTH, no vias.
    expect(v.board?.drills).toEqual({
      total: 33,
      kinds: [
        { kind: "mounting", count: 4, sizes: [{ diameter: 3.2, plated: true, count: 4 }] },
        { kind: "plated-pad", count: 29, sizes: [
          { diameter: 0.8, plated: true, count: 10 },
          { diameter: 1, plated: true, count: 2 },
          { diameter: 1.02, plated: true, count: 9 },
          { diameter: 1.5, plated: true, count: 8 },
        ] },
      ],
    });
    expect(formatDrills(v.board!.drills!)).toBe("33 drilled holes: 4 mounting holes (4 × 3.2 mm plated); 29 plated pad holes (10 × 0.8 mm, 2 × 1 mm, 9 × 1.02 mm, 8 × 1.5 mm); no vias.");
    // The agent's tool says it in its first line, so "how many holes on the pcb?" needs nothing else.
    const r = await g.call("addons.tool.run", { name: "niulang_show", args: { cell: "ecc83-pp" } });
    expect(r.text.split("\n")[0]).toBe(`Holes on ECC83 push-pull preamp board: ${formatDrills(v.board!.drills!)} (board.holes below lists only the mounting holes, with where they are.)`);
    // `item` is the old name of `cell` (Zhinü D0472), and niulang_items of niulang_cells: both still answer, saying so.
    const old = await g.call("addons.tool.run", { name: "niulang_show", args: { item: "ecc83-pp" } });
    const noTimes = (t: string) => t.replace(/"ms": \d+/g, '"ms": 0'); // the answer says how long it took
    expect(noTimes(old.text)).toBe(noTimes(`(Note: the argument item is now called cell.)\n${r.text}`));
    expect((await g.call("addons.tool.run", { name: "niulang_items", args: {} })).text).toMatch(/^\(Note: niulang_items is now called niulang_cells;.*\)\n.*ecc83-pp/s);
    g.close();
  });

  const hasCli = (() => { try { execFileSync("kicad-cli", ["version"], { stdio: "ignore" }); return true; } catch { return false; } })();
  it.skipIf(!hasCli)("the total and the plated split match kicad-cli pcb export drill (Zhinü D0014)", async () => {
    const out = mkdtempSync(join(tmpdir(), "niulang-drill-"));
    execFileSync("kicad-cli", ["pcb", "export", "drill", "--excellon-separate-th", "-o", `${out}/`, ECC83_PCB], { stdio: "ignore" });
    // Decimal Excellon: each hit (or alternate-format slot) is one line starting with X or Y after the header.
    const hits = (f: string) => readFileSync(join(out, f), "utf8").split(/\r?\n/).filter((l) => /^[XY]-?\d/.test(l)).length;
    const files = readdirSync(out);
    const pth = files.filter((f) => /-PTH\.drl$/.test(f)).reduce((n, f) => n + hits(f), 0);
    const npth = files.filter((f) => /-NPTH\.drl$/.test(f)).reduce((n, f) => n + hits(f), 0);
    const { http, url } = await listen(kb, NIULANG_ADDON_ID);
    servers.push(http);
    const g = await join_(url, agent);
    const d = (await g.call("niulang.item.get", { item: "ecc83-pp" })).board!.drills!;
    const n = (plated: boolean) => d.kinds.flatMap((k) => k.sizes).filter((s) => s.plated === plated).reduce((a, s) => a + s.count, 0);
    expect({ pth: n(true), npth: n(false) }).toEqual({ pth, npth });
    expect(d.total).toBe(pth + npth);
    g.close();
    rmSync(out, { recursive: true, force: true });
  });

  it("lists Niulang's add-ons in the one registry and turns zhinu-link off and on in the workspace's file (Niulang D0048)", async () => {
    const { http, url } = await listen(kb, NIULANG_ADDON_ID);
    servers.push(http);
    const b = await join_(url, ben);
    const g = await join_(url, agent);
    const f = await b.call("features.list", {});
    expect(f.modules.find((m) => m.id === "niulang-zhinu-link")).toMatchObject({ on: true, app: "niulang", depends: [NIULANG_ADDON_ID] });
    expect(f.modules.find((m) => m.id === NIULANG_ADDON_ID)).toMatchObject({ on: true, app: "niulang", neededBy: expect.arrayContaining(["niulang-zhinu-link", "niulang-drawings", "niulang-sheet-metal"]) });
    // Planned ones with nothing built stay out of the registry.
    expect(f.modules.some((m) => m.id === "niulang-mesh")).toBe(false);
    // Off: its method and tool go, the rest of Niulang stays; the setting says so in the workspace's one file.
    const off = await b.call("features.set", { id: "niulang-zhinu-link", on: false });
    expect(off.on).toContain(NIULANG_ADDON_ID);
    expect(off.on).not.toContain("niulang-zhinu-link");
    const file = JSON.parse(readFileSync(join(kb, "_kb", "features.json"), "utf8")) as { schemaVersion: number; on: string[]; off?: string[] };
    expect(file).toMatchObject({ schemaVersion: 3, off: ["niulang-zhinu-link"] });
    await expect(b.call("niulang.fit.check", { assembly: "ecc83-in-bad-enclosure" })).rejects.toThrow(/Board in enclosure \(Zhinü link\) add-on, which is off/);
    expect((await b.call("niulang.items.list", {})).length).toBeGreaterThan(0);
    expect((await g.call("addons.tools", {})).tools.map((t) => t.name)).not.toContain("niulang_fit");
    // On again: back, and `off` no longer lists it.
    await b.call("features.set", { id: "niulang-zhinu-link", on: true });
    expect((JSON.parse(readFileSync(join(kb, "_kb", "features.json"), "utf8")) as { off?: string[] }).off).toBeUndefined();
    expect((await b.call("niulang.fit.check", { assembly: "ecc83-in-bad-enclosure" })).findings.length).toBeGreaterThan(0);
    // "All on" covers Niulang's too (what `zhinu features on all` writes).
    await b.call("features.set", { id: "niulang-zhinu-link", on: false });
    await b.call("features.set", { id: "all", on: true });
    expect((await b.call("features.list", {})).on).toEqual(expect.arrayContaining([NIULANG_ADDON_ID, "niulang-zhinu-link"]));
    b.close();
    g.close();
    rmSync(join(kb, "_kb", "features.json"), { force: true });
  });

  it("turned on, brings what is inside it at once and says so, but for what was turned off", async () => {
    const { http, url } = await listen(kb, "core");
    servers.push(http);
    const b = await join_(url, ben);
    const r = await b.call("features.set", { id: NIULANG_ADDON_ID, on: true });
    expect(r.on).toEqual(expect.arrayContaining([NIULANG_ADDON_ID, "niulang-motion", "niulang-drawings"]));
    expect(r.message).toMatch(/Niulang \(mechanical\).*Motion.* on\.$/);
    for (const id of r.on.filter((x) => x.startsWith("niulang-"))) await b.call("features.set", { id, on: false });
    await b.call("features.set", { id: NIULANG_ADDON_ID, on: false });
    expect((await b.call("features.set", { id: NIULANG_ADDON_ID, on: true })).on).toEqual([NIULANG_ADDON_ID]);
    expect((await b.call("features.set", { id: "niulang-motion", on: true })).message).toBe("Motion on.");
    b.close();
    rmSync(join(kb, "_kb", "features.json"), { force: true });
  });

  it("has none of it while the add-on is off", async () => {
    const { http, url } = await listen(kb, "core");
    servers.push(http);
    const g = await join_(url, agent);
    expect((await g.call("addons.tools", {})).tools).toEqual([]);
    await expect(g.call("niulang.fit.check", { assembly: "ecc83-in-bad-enclosure" })).rejects.toThrow(/Niulang \(mechanical\) add-on, which is off/);
    g.close();
  });
});
