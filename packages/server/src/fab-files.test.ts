/**
 * Fab files through the live session (D0275): `layout.fab.write` writes Gerber X2 + Excellon from Zhinü's own
 * writers for the open design's board into <design>/exports/fab/, tells the design's windows ("files"),
 * keeps the result (`layout.fab.get`), and the agent tool `write_fab_files` does the same in words. The
 * GF180 sample writes GDS through the same call.
 */
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import type { AddressInfo } from "node:net";
import { join } from "node:path";
import { runTool, type ToolContext } from "@zhinu/agent";
import { parseExcellon, parseGerber } from "@zhinu/board/fab";
import { type Actor, connectSession, type Events, type SessionClient } from "@zhinu/core";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { serve } from "./index.ts";
process.env.ZHINU_AGENT_EDITS = "propose"; // written for Manual mode (D0041); Auto, the default since D0380, has its own tests
process.env.ZHINU_KB = mkdtempSync(join(tmpdir(), "zhinu-ws-"));
process.env.ZHINU_CONFIG_DIR = mkdtempSync(join(tmpdir(), "zhinu-cfg-"));
process.env.ZHINU_FEATURES = "layout";
writeFileSync(join(process.env.ZHINU_CONFIG_DIR, "roles.json"), JSON.stringify({ people: {} }));

const REPO = join(import.meta.dirname, "../../..");
const ben: Actor = { kind: "human", id: "Ben" };
const agent: Actor = { kind: "agent", id: "test-agent", model: "qwen3-coder-30b", provider: "ollama (local)", onBehalfOf: "Ben" };

const fixtures = mkdtempSync(join(tmpdir(), "zhinu-fx-"));
mkdirSync(join(fixtures, "tiny"));
copyFileSync(join(REPO, "fixtures/kicad/rc_filter/rc_filter.kicad_sch"), join(fixtures, "tiny/tiny.kicad_sch"));
copyFileSync(join(REPO, "fixtures/board/tiny/tiny.kicad_pcb"), join(fixtures, "tiny/tiny.kicad_pcb"));

let url = "";
let close: () => void;
beforeAll(async () => {
  const http = await serve(0, { fixtures });
  url = `ws://127.0.0.1:${(http.address() as AddressInfo).port}/rpc`;
  close = () => http.close();
});
afterAll(() => close());

const connect = (a: Actor) => connectSession(url, a, WebSocket as never);
const next = <E extends keyof Events>(c: SessionClient, e: E) => new Promise<Events[E]>((r) => { const off = c.on(e, (d) => { off(); r(d); }); });
const toolCtx = (c: SessionClient): ToolContext => ({ call: ((m: string, p: unknown) => c.call(m as never, p as never)) as ToolContext["call"], project: async () => null as never });

describe("fab files through the session (D0275)", () => {
  it("writes Gerbers and drill files for the design's board, keeps the result, tells its windows", async () => {
    const human = await connect(ben);
    await human.call("cell.open", { id: "fixture/tiny" });
    expect(await human.call("layout.fab.get", {})).toBeNull();
    const told = next(human, "files");
    const r = await human.call("layout.fab.write", {});
    expect(await told).toMatchObject({ designId: "tiny" }); // the first change made it a cell: its own id (Q0084)
    expect(r.from).toBe("kicad_pcb");
    expect(r.technology).toBe("pcb");
    expect(r.dir).toMatch(/exports[\\/]fab$/);
    const names = r.files.map((f) => f.name);
    expect(names).toEqual(expect.arrayContaining(["tiny-F_Cu.gtl", "tiny-B_Cu.gbl", "tiny-Edge_Cuts.gm1"]));
    for (const f of r.files) expect(existsSync(join(r.dir, f.name)), f.name).toBe(true);
    const top = parseGerber(readFileSync(join(r.dir, "tiny-F_Cu.gtl"), "utf8"));
    expect(top.warnings).toEqual([]);
    expect(top.objects.length).toBeGreaterThan(0);
    const drills = r.files.filter((f) => f.kind === "drill");
    for (const d of drills) expect(parseExcellon(readFileSync(join(r.dir, d.name), "utf8"), d.name).warnings).toEqual([]);
    expect((await human.call("layout.fab.get", {}))?.files.length).toBe(r.files.length);
    expect(r.by).toBe("Ben");
  });

  it("the agent tool says what it wrote; the GF180 sample writes GDS", async () => {
    const bot = await connect(agent);
    await bot.call("cell.open", { id: "fixture/tiny" });
    const out = dir();
    const { text, isError } = await runTool("write_fab_files", { dir: out, layers: ["F.Cu", "Edge.Cuts"] }, toolCtx(bot));
    expect(isError, text).toBe(false);
    expect(text).toMatch(/Wrote \d+ fab files/);
    expect(text).toMatch(/tiny-F_Cu\.gtl: F\.Cu \(Copper,L1,Top\): \d+ flashes/);
    expect(text).not.toMatch(/B_Cu/);
    expect(existsSync(join(out, "tiny-F_Cu.gtl"))).toBe(true);
    const gds = await bot.call("layout.fab.write", { sample: "gf180", dir: dir() });
    expect(gds.technology).toBe("ic");
    expect(gds.files.map((f) => f.kind)).toEqual(["gds"]);
    expect(gds.by).toBe("qwen3-coder-30b");
  });
});

const dir = () => mkdtempSync(join(tmpdir(), "zhinu-fab-out-"));
