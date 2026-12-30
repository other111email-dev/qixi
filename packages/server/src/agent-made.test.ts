/** What an agent makes and whether its person sees it (batch 55 item 7, Qixi Q0121): in either app, imported too, and with settings that can't be written. */
import { existsSync, mkdirSync, mkdtempSync, rmSync } from "node:fs";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type Actor, connectSession, type ModuleManifest, type SessionClient } from "@zhinu/core";
import { runTool, type ToolContext } from "@zhinu/agent";
import { newKbFiles } from "@zhinu/kb";
import { initKb } from "@zhinu/kb-host";
import { afterAll, beforeAll, expect, it, vi } from "vitest";
import type { HostAddon, HostAddonContext } from "./host-addon.ts";
import { serve } from "./index.ts";

/** An app like Niulang's: it says which cell each of its windows is on. */
const items = new Map<string, string>();
const fakeNiulang = (): HostAddon => ({
  manifest: { id: "fakeniulang", name: "Fake Niulang", description: "tests", depends: [], decisions: ["0316"], why: "tests", methods: ["fakeniulang.open"], events: [], cli: [], panels: [], knowledge: { kinds: [], paths: [] }, app: "niulang" } as ModuleManifest,
  handlers: () => ({
    "fakeniulang.open": (async (p: { item: string }, ctx: HostAddonContext) => {
      items.set(ctx.connection, p.item);
      return null;
    }) as never,
  }),
  chatHome: (c) => (items.get(c) ? { dir: `projects/x/${items.get(c)}/mechanical/chat`, id: items.get(c)!, label: items.get(c)! } : undefined),
  closed: (c) => void items.delete(c),
});

let http: Server, url = "", config = "";
const open: SessionClient[] = [];
beforeAll(async () => {
  process.env.ZHINU_FEATURES = "fakeniulang";
  process.env.ZHINU_CONFIG_DIR = config = mkdtempSync(join(tmpdir(), "zhinu-made-cfg-"));
  const kb = join(mkdtempSync(join(tmpdir(), "zhinu-made-")), "kb");
  initKb(kb, newKbFiles("Agent made test"));
  http = await serve(0, { fixtures: join(import.meta.dirname, "../../../fixtures/kicad") }, { workspace: kb, addons: [fakeNiulang()] });
  url = `ws://127.0.0.1:${(http.address() as AddressInfo).port}/rpc`;
}, 60_000);
afterAll(() => {
  for (const c of open) c.close();
  http?.close();
  delete process.env.ZHINU_FEATURES;
});

async function join_(actor: Actor, app?: string): Promise<SessionClient> {
  const c = await connectSession(url, actor, WebSocket as never, 30_000, app ? { app } : undefined);
  open.push(c);
  return c;
}
const person = (id: string, app?: string) => join_({ kind: "human", id }, app);
async function agentOf(id: string) {
  const c = await join_({ kind: "agent", id: `a-${id}`, model: "test-model", provider: "vitest", onBehalfOf: id });
  const ctx: ToolContext = { call: ((m: never, p: never) => c.call(m, p)) as ToolContext["call"], project: async () => (await c.call("state.get", {}))?.project };
  return async (name: string, args: unknown) => {
    const r = await runTool(name, args, ctx);
    expect(r.isError, r.text).toBe(false);
    return r.text;
  };
}
const NETLIST = "[\nR1\n0603\n10k\n]\n[\nR2\n0603\n10k\n]\n(\nMID\nR1-1\nR2-1\n)\n";

it("a window of the other app that is on the cell counts as seeing it; its page promises no Show it", async () => {
  const ada = await person("Ada", "niulang"), run = await agentOf("Ada");
  const made = await run("create_cell", { name: "Ada one" });
  expect(made).toMatch(/doesn't see it yet.*listed in the Workspace/s);
  expect(made).not.toContain("Show it");
  expect(await run("open_cell", { id: "ada-one" })).toMatch(/doesn't see it yet/);
  await ada.call("fakeniulang.open" as never, { item: "ada-one" } as never);
  expect(await run("open_cell", { id: "ada-one" })).not.toMatch(/doesn't see/);
  // Qixi's page beside it has the line.
  await person("Ada");
  expect(await run("create_cell", { name: "Ada two" })).toContain('"Your agent made Ada two" with a Show it');
});

it("an imported cell says so too, and is listed; the same file again opens the one that is there", async () => {
  const bob = await person("Bob"), run = await agentOf("Bob");
  const made: unknown[] = [];
  bob.on("agentMade", (m) => made.push(m));
  const r = await run("import_netlist", { text: NETLIST, name: "Bob net" });
  expect(r).toMatch(/^Made bob-net: 2 parts.*"Your agent made Bob net" with a Show it/s);
  await expect.poll(() => made).toMatchObject([{ cell: "bob-net", title: "Bob net" }]);
  expect((await bob.call("prefs.get", {})).workspace?.cells).toEqual(["bob-net"]);
  expect(await run("import_netlist", { text: NETLIST, name: "Bob net" })).toMatch(/doesn't see it yet.*Workspace/s);
  expect(made).toHaveLength(1);
});

it("settings that can't be written don't make a made cell look like a failed one", async () => {
  const cy = await person("Cy"), run = await agentOf("Cy");
  const made: unknown[] = [], warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
  cy.on("agentMade", (m) => made.push(m));
  // A folder where the settings' next file is written.
  const block = join(config, `prefs.json.${process.pid}.tmp`);
  mkdirSync(block);
  try {
    expect(await run("create_cell", { name: "Cy one" })).toMatch(/^Created "Cy one"/);
    await expect.poll(() => made).toHaveLength(1);
    expect(warn.mock.calls.flat().join("\n")).toContain("cy-one is made, but couldn't be added");
  } finally {
    rmSync(block, { recursive: true });
    warn.mockRestore();
  }
  expect(existsSync(block)).toBe(false);
  await run("create_cell", { name: "Cy two" });
  expect((await cy.call("prefs.get", {})).workspace?.cells).toEqual(["cy-two"]);
});
