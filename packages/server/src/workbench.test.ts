/** Workbench tabs through the session (D0088): agents open tabs in the person's view; PDFs from the design folder and the web. */
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type Actor, connectSession, type Events, type SessionClient } from "@zhinu/core";
import { runTool, SessionLink } from "@zhinu/agent";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { serve } from "./index.ts";
process.env.ZHINU_AGENT_EDITS = "propose"; // written for Manual mode (D0041); Auto, the default since D0380, has its own tests
process.env.ZHINU_KB = mkdtempSync(join(tmpdir(), "zhinu-ws-"));
process.env.ZHINU_CONFIG_DIR = mkdtempSync(join(tmpdir(), "zhinu-cfg-"));

const REPO = join(import.meta.dirname, "../../..");
const ben: Actor = { kind: "human", id: "Ben" };
const agent: Actor = { kind: "agent", id: "test-agent", model: "test-model", provider: "vitest (not an AI)", onBehalfOf: "Ben" };
const PDF = "%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF\n";

let url = "";
let web = "";
const servers: Server[] = [];
beforeAll(async () => {
  const http = await serve(0, { fixtures: join(REPO, "fixtures/kicad") });
  servers.push(http);
  url = `ws://127.0.0.1:${(http.address() as AddressInfo).port}/rpc`;
  // A tiny "web": one PDF, one HTML page, one redirect.
  const site = createServer((req, res) => {
    if (req.url === "/ds.pdf") return res.writeHead(200, { "content-type": "application/pdf" }).end(PDF);
    if (req.url === "/moved") return res.writeHead(302, { location: "/ds.pdf" }).end();
    res.writeHead(200, { "content-type": "text/html" }).end("<html>not a pdf</html>");
  });
  await new Promise<void>((r) => site.listen(0, "127.0.0.1", r));
  servers.push(site);
  web = `http://127.0.0.1:${(site.address() as AddressInfo).port}`;
});
afterAll(() => servers.forEach((s) => s.close()));

const connect = (a: Actor) => connectSession(url, a, WebSocket as never);
const next = <E extends keyof Events>(c: SessionClient, e: E) => new Promise<Events[E]>((r) => { const off = c.on(e, (d) => { off(); r(d); }); });

describe("workbench tabs (D0088)", () => {
  it("an agent opens tabs in its person's view; bad requests are refused", async () => {
    const human = await connect(ben);
    const bot = await connect(agent);
    await human.call("cell.open", { id: "fixture/rc_filter" });
    const seen = next(human, "tab");
    expect((await bot.call("view.openTab", { tab: "table", table: "bom" })).delivered).toBeGreaterThanOrEqual(1);
    expect(await seen).toMatchObject({ tab: "table", table: "bom", by: { kind: "agent", model: "test-model" } });
    await expect(bot.call("view.openTab", { tab: "browser", url: "javascript:alert(1)" })).rejects.toThrow(/Only http/);
    await expect(bot.call("view.openTab", { tab: "plot", data: { x: { values: [1] }, traces: [] } as never })).rejects.toThrow(/at least one trace/);

    // The agent tools: open_tab and open_datasheet, through the same session.
    const link = new SessionLink(() => connect(agent));
    const plot = next(human, "tab");
    const r = await runTool("open_tab", { tab: "plot", data: { x: { name: "time", unit: "s", values: [0, 1] }, traces: [{ name: "V(out)", y: [0, 1] }] } }, link);
    expect(r.text).toMatch(/Opened the plot tab/);
    expect((await plot).data).toEqual({ schemaVersion: 1, x: { name: "time", unit: "s", values: [0, 1] }, traces: [{ name: "V(out)", y: [0, 1] }] });
    expect((await runTool("open_datasheet", { ref: "R1" }, link)).text).toMatch(/no datasheet link/);
    link.close();
    human.close();
    bot.close();
  });

  it("an agent explodes sub-sheets in its person's view with view.explode / explode_sheet (D0091, D0187)", async () => {
    const human = await connect(ben);
    const bot = await connect(agent);
    await human.call("cell.open", { id: "fixture/rc_filter" });
    const seen = next(human, "explode");
    expect((await bot.call("view.explode", { sheet: "Power", levels: 2 })).delivered).toBeGreaterThanOrEqual(1);
    expect(await seen).toMatchObject({ sheet: "Power", levels: 2, by: { kind: "agent", model: "test-model" } });
    await expect(bot.call("view.explode", { levels: -1 })).rejects.toThrow(/levels must be/);
    await expect(bot.call("view.explode", { levels: "lots" as never })).rejects.toThrow(/levels must be/);
    const link = new SessionLink(() => connect(agent));
    const all = next(human, "explode");
    const r = await runTool("explode_sheet", { levels: "all" }, link);
    expect(r.text).toMatch(/every sub-sheet on the sheet shown exploded to all levels/);
    const ev = await all;
    expect(ev.levels).toBe("all");
    expect(ev.sheet).toBeUndefined();
    // Explode is on/off (D0187): levels may be left out (= on, all levels); the tool's 0 collapses.
    const bare = next(human, "explode");
    await bot.call("view.explode", { sheet: "Power" });
    expect(await bare).toMatchObject({ sheet: "Power", levels: "all" });
    const off = next(human, "explode");
    expect((await runTool("explode_sheet", { sheet: "Power", levels: 0 }, link)).text).toMatch(/sub-sheet Power collapsed/);
    expect((await off).levels).toBe(0);
    const on = next(human, "explode");
    expect((await runTool("explode_sheet", { sheet: "Power" }, link)).text).toMatch(/sub-sheet Power exploded to all levels/);
    expect((await on).levels).toBe("all");
    link.close();
    human.close();
    bot.close();
  });

  it("reads a PDF's bytes from the design folder, and fetches PDFs (only PDFs) from the web", async () => {
    const human = await connect(ben);
    await human.call("cell.open", { id: "fixture/rc_filter" });
    await human.call("cell.export", {}); // makes the design folder
    const dir = join(process.env.ZHINU_KB!, "projects", "rc_filter", "rc_filter", "views", "schematic", "datasheets") /* the design folder (Qixi Q0008) */;
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, "r.pdf"), PDF);
    expect(Buffer.from((await human.call("files.readBytes", { root: "design", path: "datasheets/r.pdf" })).base64, "base64").toString()).toBe(PDF);
    await expect(human.call("files.readBytes", { root: "design", path: "../../x.pdf" })).rejects.toThrow(/Not allowed/);

    const got = await human.call("web.fetchPdf", { url: `${web}/moved` });
    expect(Buffer.from(got.base64, "base64").toString()).toBe(PDF);
    expect(got.url).toBe(`${web}/ds.pdf`);
    await expect(human.call("web.fetchPdf", { url: `${web}/page` })).rejects.toThrow(/didn't send a PDF/);
    await expect(human.call("web.fetchPdf", { url: "file:///etc/passwd" })).rejects.toThrow(/Only http/);
    human.close();
  }, 30_000); // exports to KiCad first (runs kicad-cli when installed)
});
