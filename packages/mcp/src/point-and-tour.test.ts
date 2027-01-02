/** A person's agent shows them round (Q0127): the tour for who may edit and who may look, and pointing at a button of their page. */
import { mkdtempSync } from "node:fs";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { TOOLS } from "@zhinu/agent";
import { type AccessLevel, type Actor, connectSession, type Events, type PointAnswer, type SessionClient } from "@zhinu/core";
import { afterAll, beforeAll, expect, it } from "vitest";

process.env.ZHINU_KB = mkdtempSync(join(tmpdir(), "zhinu-tour-kb-"));
process.env.ZHINU_CONFIG_DIR = mkdtempSync(join(tmpdir(), "zhinu-tour-cfg-"));
process.env.ZHINU_FEATURES = "all";
const { serve, Gate, AccessStore } = await import("@zhinu/server");
const { MCP_INSTRUCTIONS, FIRST_ANSWER } = await import("./instructions.ts");

let http: Server, base = "";
const store = new AccessStore(), open: { close(): unknown }[] = [];
const token = (name: string, level: AccessLevel) => store.redeem(store.invite({ person: name, level, by: "test" }).code, "")!.token;
async function page(name: string, t: string): Promise<SessionClient> {
  const Socket = class extends WebSocket { constructor(url: string) { super(url, { headers: { cookie: `qixi_device_${new URL(base).port}=${t}`, origin: base } } as never); } } as never;
  const c = await connectSession(`${base.replace("http", "ws")}/rpc`, { kind: "human", id: name } as Actor, Socket, 5000);
  open.push(c);
  return c;
}
async function agent(key: string) {
  const c = new Client({ name: "claude-code", version: "9.9" });
  await c.connect(new StreamableHTTPClientTransport(new URL(`${base}/mcp`), { requestInit: { headers: { authorization: `Bearer ${key}` } } }) as never);
  open.push(c);
  const run = async (name: string, args: Record<string, unknown> = {}) => ((await c.callTool({ name, arguments: args })) as { content: { text?: string }[] }).content.map((x) => x.text ?? "").join("\n");
  await run("list_cells"); // what is said once for a session comes with the first answer
  return run;
}
const answers = (c: SessionClient, how: (p: Events["point"]) => Partial<PointAnswer>) =>
  c.on("point", (p) => void c.call("view.pointed", { ask: p.ask, answer: { app: "zhinu", ...how(p) } }));

beforeAll(async () => {
  http = await serve(0, { fixtures: join(import.meta.dirname, "../../../fixtures/kicad") }, { gate: new Gate({ signIn: true, store }), mcp: () => import("./http.ts").then((m) => m.mcpHttp) });
  base = `http://127.0.0.1:${(http.address() as AddressInfo).port}`;
});
afterAll(() => {
  for (const c of open) void c.close();
  http.close();
});

it("the tour names only tools that there are, and a viewer's asks for no change", async () => {
  const mei = await agent(store.addProgram((token("Mei", "editor"), "Mei"), "x").key), ann = await agent(store.addProgram((token("Ann", "viewer"), "Ann"), "x").key);
  const edits = await mei("qixi_tour"), looks = await ann("qixi_tour"), names = new Set(TOOLS.map((t) => t.name));
  expect(edits).toMatch(/first_project[\s\S]*set_field[\s\S]*Their own project/);
  expect(looks).toContain("change nothing");
  expect(looks).not.toMatch(/first_project|set_field|create_cell|`simulate`/);
  for (const text of [edits, looks]) {
    expect(text).toContain("wait until they say to go on");
    expect(text).toContain("If you answer in Qixi's own chat, they are in Qixi already");
    expect(text).toContain("Their own designs, and other people's, stay as they are");
    for (const [, n] of text.matchAll(/`([a-z]+_[a-z_]+|highlight|simulate)`/g)) expect(names, n).toContain(n);
  }
  for (const text of [MCP_INSTRUCTIONS, FIRST_ANSWER]) expect(text).toMatch(/Start the Qixi tour[\s\S]*qixi_tour/);
});

it("points at a button in the person's page, a viewer's too, with no cell open, and takes it away", async () => {
  const t = token("Vic", "viewer"), vic = await page("Vic", t), asked: Events["point"][] = [];
  const other = await page("Eve", token("Eve", "editor")), notHers: unknown[] = [];
  other.on("point", (p) => notHers.push(p));
  let ringed = false, tabs: string[][] | undefined;
  answers(vic, (p) => {
    asked.push(p);
    if (p.clear) return { ...(ringed ? { cleared: true } : {}) };
    ringed = p.control === "Files" || p.control === "Find";
    if (p.control === "Files") return { found: { name: "Show files", where: "the bar" } };
    if (p.control === "Find") return { found: { name: "Find", where: "Schematic" }, opened: "the Tools menu at the bottom", others: ["Library"], phone: true };
    return { there: ["Show files", "Simulate"], windows: ["Schematic"], ...(tabs ? { tabs } : {}) };
  });
  const run = await agent(store.addProgram("Vic", "x").key);
  expect(await run("highlight", { control: "Files", text: "All designs are here" })).toBe(`Ringed "Show files" in the bar. You didn't press it: the person does. Your words stand beside buttons of the bar only; elsewhere it says to read the button first.`);
  expect(asked[0]).toMatchObject({ control: "Files", text: "All designs are here" });
  expect(asked[0]!.by).toMatchObject({ kind: "agent", onBehalfOf: "Vic" });
  // Which agent's ring it is: the same for all of one's, another for another's, so none clears another's.
  const second = await agent(store.addProgram("Vic", "y").key);
  await second("highlight", { control: "Simulate" });
  expect(asked[1]!.from).not.toBe(asked[0]!.from);
  expect(asked.splice(1, 1)).toHaveLength(1);
  ringed = true;
  expect(await run("clear_my_overlays")).toBe("The ring round the button is gone.");
  expect(asked[1]).toMatchObject({ clear: true, from: asked[0]!.from });
  const behind = await run("highlight", { control: "Find", window: "Schematic" });
  expect(behind).toContain("the Tools menu at the bottom was opened: say so");
  expect(behind).toContain("Another of that name is in Library");
  const none = await run("highlight", { control: "Print" });
  expect(none).toContain(`Nothing is called "Print", so nothing is ringed. There is: "Show files", "Simulate". Open windows: "Schematic".`);
  tabs = [["3D", "Schematic"]];
  expect(await run("highlight", { control: "Print" })).toContain(`Open windows: "Schematic". "3D", "Schematic" are tabs of one window, "3D" in front.`);
  expect(await run("highlight", {})).toMatch(/Say targets .* or control/);
  expect(notHers).toEqual([]);
});

it("says so when the person has no page open, or it doesn't answer; and nobody else answers for it", async () => {
  const run = await agent(store.addProgram((token("Zoe", "editor"), "Zoe"), "x").key);
  expect(await run("highlight", { control: "Files" })).toMatch(/no Qixi page open/);
  const zoe = await page("Zoe", token("Zoe", "editor")), eve = await page("Eve", token("Eve", "editor"));
  zoe.on("point", (p) => void eve.call("view.pointed", { ask: p.ask, answer: { app: "zhinu", found: { name: "Made up" } } }));
  expect(await run("highlight", { control: "Files" })).toMatch(/didn't answer/);
  // An agent that rang nothing asks no page: one that sleeps would hold up clear_my_overlays for nothing.
  const asked: unknown[] = [], other = await agent(store.addProgram("Zoe", "y").key);
  zoe.on("point", (p) => asked.push(p));
  await other("clear_my_overlays");
  expect(asked).toEqual([]);
});
