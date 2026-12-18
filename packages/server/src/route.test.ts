/**
 * Routing through the live session (D0281–D0285) on KiCad's ecc83 demo started as the design's own board:
 * the rules a route uses, a walkaround plan, the autorouter as a job in its own process whose result is a
 * proposal (kept by a person; an agent's too), Stop, the Specctra DSN / SES files, Freerouting's absence
 * said in words. Needs KiCad's demos (skips without).
 */
import { existsSync, mkdtempSync, readFileSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { collectDrcItems, poly, topCell } from "@zhinu/board";
import { type Actor, connectSession } from "@zhinu/core";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { serve } from "./index.ts";
process.env.ZHINU_AGENT_EDITS = "propose"; // written for Manual mode (D0041); Auto, the default since D0380, has its own tests

process.env.ZHINU_KB = mkdtempSync(join(tmpdir(), "zhinu-ws-"));
process.env.ZHINU_CONFIG_DIR = mkdtempSync(join(tmpdir(), "zhinu-cfg-"));
process.env.ZHINU_FEATURES = "layout";
delete process.env.ZHINU_FREEROUTING;

const DEMOS = process.env.KICAD_DEMOS_DIR ?? "/usr/share/kicad/demos";
const have = existsSync(join(DEMOS, "ecc83/ecc83-pp.kicad_pcb"));
const ben: Actor = { kind: "human", id: "Ben" };
const agent: Actor = { kind: "agent", id: "chat-1", model: "claude-opus-5-5", provider: "anthropic (cloud)", onBehalfOf: "Ben" };

let url = "";
let close: () => void;
beforeAll(async () => {
  const http = await serve(0, { demos: DEMOS });
  url = `ws://127.0.0.1:${(http.address() as AddressInfo).port}/rpc`;
  close = () => http.close();
});
afterAll(() => close?.());
const connect = (a: Actor) => connectSession(url, a, WebSocket as never);

describe.skipIf(!have)("routing on the design's own board (D0281–D0285)", () => {
  it("plans, autoroutes as a job into a proposal, stops, and hands off to Specctra", { timeout: 300_000 }, async () => {
    const c = await connect(ben);
    await c.call("cell.open", { id: "demo/ecc83" });
    await expect(c.call("layout.route.rules", {})).rejects.toThrow(/no layout of its own/);
    await c.call("layout.start", { from: "board" });
    const db = (await c.call("layout.get", {})).layout!;

    // The rules: from the KiCad project beside the board.
    const rules = await c.call("layout.route.rules", { net: "GND" });
    expect(rules.width).toBeGreaterThan(0);
    expect(rules.via?.drill).toBeGreaterThan(0);
    expect(rules.text).toMatch(/width .* mm/);

    // A walkaround plan between two pads of one net (changes nothing).
    const pads = collectDrcItems(db).filter((i) => i.kind === "pad" && i.layer === "B.Cu" && i.net);
    const byNet = new Map<string, typeof pads>();
    for (const p of pads) (byNet.get(p.net!) ?? byNet.set(p.net!, []).get(p.net!)!).push(p);
    const [net, two] = [...byNet].find(([, l]) => l.length >= 2)!;
    const centre = (i: (typeof pads)[number]) => {
      const b = poly.featureBox(i.feature);
      return { x: Math.round((b.x0 + b.x1) / 2), y: Math.round((b.y0 + b.y1) / 2) };
    };
    const plan = await c.call("layout.route.plan", { net, layer: "B.Cu", from: centre(two[0]!), to: centre(two[1]!) });
    expect(plan.points.length).toBeGreaterThanOrEqual(2);
    expect(plan.text).toContain(net);
    expect((await c.call("layout.get", {})).layout).toEqual(db);

    // Stop: the job is cancelled, nothing is proposed.
    const running = c.call("layout.route.autoroute", { unroute: true });
    let id: string | undefined;
    for (let k = 0; k < 100 && !id; k++) {
      await new Promise((r) => setTimeout(r, 50));
      id = (await c.call("jobs.list", {})).jobs.find((j) => j.kind === "autoroute" && j.state === "running")?.id;
    }
    expect(id).toBeDefined();
    await c.call("jobs.cancel", { id: id! });
    await expect(running).rejects.toThrow(/stopped/);
    expect((await c.call("layout.get", {})).proposals.filter((p) => p.opsStatus === "pending")).toEqual([]);

    // Autoroute two nets from scratch: one proposal; the board doesn't change until Ben keeps it.
    // Two nets joined only by tracks (not GND: its zone joins its pads whatever the tracks do).
    const zoned = new Set(collectDrcItems(db).filter((i) => i.kind === "zone").map((i) => i.net));
    const nets = [...byNet].filter(([n, l]) => l.length >= 2 && !zoned.has(n)).map(([n]) => n).slice(0, 2);
    expect(nets).toHaveLength(2);
    const r = await c.call("layout.route.autoroute", { nets, unroute: true });
    expect(r.proposal).toBeDefined();
    expect(r.routed, r.text).toBe(2);
    expect(r.tracks).toBeGreaterThan(0);
    expect(r.drc, r.text).toMatchObject({ errors: 0, unconnected: 0 });
    expect(r.text).toMatch(/Proposed as one change/);
    expect((await c.call("layout.get", {})).layout).toEqual(db);
    await c.call("layout.decide", { proposal: r.proposal!, names: "all", decision: "accepted" });
    const after = (await c.call("layout.get", {})).layout!;
    const mine = topCell(after).shapes.filter((s) => s.purpose === "track" && nets.includes(s.net ?? ""));
    expect(mine.length).toBe(r.tracks);
    // One undo step takes the whole route back.
    await c.call("layout.undo", {});
    expect(topCell((await c.call("layout.get", {})).layout!).shapes.length).toBe(topCell(db).shapes.length);

    // An agent's autoroute is a proposal it can't keep itself.
    const a = await connect(agent);
    const ra = await a.call("layout.route.autoroute", { nets: nets.slice(0, 1), unroute: true });
    expect(ra.proposal).toBeDefined();
    await expect(a.call("layout.decide", { proposal: ra.proposal!, names: "all", decision: "accepted" })).rejects.toThrow(/Agents don't decide/);
    // Asked again (batch 14 item 2, D0318): the new route proposal replaces the pending one for the same net, and says so.
    const rb = await a.call("layout.route.autoroute", { nets: nets.slice(0, 1), unroute: true });
    expect(rb.replaced).toEqual([ra.proposal]);
    expect(rb.text).toMatch(/replaces the pending route proposal/);
    expect((await c.call("layout.get", {})).proposals.filter((p) => p.opsStatus === "pending").map((p) => p.id)).toEqual([rb.proposal]);
    await c.call("layout.decide", { proposal: rb.proposal!, names: "all", decision: "rejected" });
    // Every keep, drop and replace is in the design's history (cell_history reads query.history).
    const hist = (await c.call("query.history", {})).filter((b) => b.area === "layout").flatMap((b) => b.changes.map((x) => x.text));
    expect(hist.some((t) => /^Kept a route of /.test(t))).toBe(true);
    expect(hist.some((t) => /^Replaced a route of /.test(t))).toBe(true);
    expect(hist.at(-1)).toMatch(/^Dropped a route of /);

    // Specctra: DSN written into the design's exports; a session read back as a proposal.
    const dsn = await c.call("layout.route.exportDsn", {});
    expect(existsSync(dsn.file)).toBe(true);
    expect(readFileSync(dsn.file, "utf8")).toMatch(/^\(pcb /);
    const ses = await c.call("layout.route.importSes", { text: '(session "x.ses" (routes (resolution um 10) (library_out (padstack "Via[0-1]_600:300_um" (shape (circle F.Cu 6000)) (attach off))) (network_out (net "GND" (via "Via[0-1]_600:300_um" 100000 -100000)))))' });
    expect(ses.text).toMatch(/1 via/);
    expect(ses.proposal).toBeDefined();
    await expect(c.call("layout.route.freeroute", {})).rejects.toThrow(/ZHINU_FREEROUTING/);
    c.close();
    a.close();
  });
});
