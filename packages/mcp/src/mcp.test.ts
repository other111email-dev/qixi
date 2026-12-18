import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
/**
 * End to end: the real bridge program over stdio (as Claude Code would run it),
 * driven by the official MCP client, against a live session server.
 */
import type { AddressInfo } from "node:net";
import { join } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { ToolListChangedNotificationSchema } from "@modelcontextprotocol/sdk/types.js";
import { connectSession } from "@zhinu/core";
import { serve } from "@zhinu/server";
import { afterAll, beforeAll, expect, it } from "vitest";
process.env.ZHINU_AGENT_EDITS = "propose"; // written for Manual mode (D0041); Auto, the default since D0380, has its own tests
process.env.ZHINU_KB = mkdtempSync(join(tmpdir(), "zhinu-ws-")); // never save into the real workspace from tests
process.env.ZHINU_CONFIG_DIR = mkdtempSync(join(tmpdir(), "zhinu-cfg-"));
delete process.env.ZHINU_FEATURES; // the bare core

const REPO = join(import.meta.dirname, "../../..");
let url = "";
let stop: () => void;
let mcp: Client;

beforeAll(async () => {
  const http = await serve(0, { fixtures: join(REPO, "fixtures/kicad") });
  url = `ws://127.0.0.1:${(http.address() as AddressInfo).port}/rpc`;
  stop = () => http.close();
  mcp = new Client({ name: "zhinu-test-client", version: "1.0.0" });
  await mcp.connect(
    new StdioClientTransport({
      command: process.execPath,
      args: ["--no-warnings", join(import.meta.dirname, "main.ts"), "--url", url, "--model", "test-model", "--provider", "vitest (not an AI)", "--on-behalf-of", "Ben"],
    }),
  );
}, 30_000);
afterAll(async () => {
  await mcp.close();
  stop();
});

const call = async (name: string, args: Record<string, unknown> = {}) => {
  const r = (await mcp.callTool({ name, arguments: args })) as { content: { text: string }[]; isError?: boolean };
  return { text: r.content.map((c) => c.text).join("\n"), isError: !!r.isError };
};

it("exposes Zhinü's tools", async () => {
  const names = (await mcp.listTools()).tools.map((t) => t.name);
  expect(names).toEqual(expect.arrayContaining(["list_cells", "open_cell", "cell_summary", "get_part", "get_net", "trace_signal_path", "highlight", "annotate", "draw_arrow", "create_walkthrough", "clear_my_overlays", "set_status", "show_probe", "clear_probes"]));
});

it("lists only the core's tools until an add-on is on, then its tools appear (D0127)", async () => {
  const names = async () => (await mcp.listTools()).tools.map((t) => t.name);
  const before = await names();
  expect(before).toEqual(expect.arrayContaining(["list_features", "request_feature", "simulate", "release_check", "get_bom"]));
  for (const t of ["faults_generate", "lab_read", "units_list", "system_netlist", "bringup_plan", "review_layout", "sim_model_write", "import_altium", "get_session_map"]) expect(before).not.toContain(t);
  expect((await call("list_features")).text).toMatch(/\[off\] faults/);
  // A person turns the fault library on: the bridge follows the session's event.
  const ben = await connectSession(url, { kind: "human", id: "Ben" }, WebSocket as never);
  const changed = new Promise<void>((res) => mcp.setNotificationHandler(ToolListChangedNotificationSchema, () => res()));
  await ben.call("features.set", { id: "faults", on: true });
  await changed;
  await expect.poll(names).toContain("faults_generate");
  expect(await names()).not.toContain("lab_read");
  await ben.call("features.set", { id: "faults", on: false });
  await expect.poll(names).not.toContain("faults_generate");
  ben.close();
});

it("lets an agent explore, trace and explain a design, recorded under its identity", async () => {
  expect((await call("list_cells")).text).toContain("fixture/reused_sheet");
  expect((await call("open_cell", { id: "fixture/reused_sheet" })).text).toContain("Opened");
  expect((await call("cell_summary")).text).toMatch(/R201\s+4k7/);
  expect((await call("get_part", { ref: "C101" })).text).toContain("→ VREF");
  expect((await call("get_net", { name: "VREF" })).text).toBe("VREF: C101.2 C201.2");

  const trace = await call("trace_signal_path", { from: "R1", to: "C201", why: "show how the input reaches stage B" });
  expect(trace.text).toContain("through R201");
  expect(trace.text).toContain("Shown to the user.");

  expect((await call("annotate", { target: "C201", text: "Stage B output filter cap" })).isError).toBe(false);
  expect((await call("create_walkthrough", { title: "Two stages", steps: [{ target: "R1", text: "Input" }, { target: "R101", text: "Stage A" }] })).text).toContain("2 steps");

  // What a person in the session sees: overlays and a walkthrough, made by this agent.
  const viewer = await connectSession(url, { kind: "human", id: "Ben" }, WebSocket as never);
  const st = (await viewer.call("state.get", {}))!;
  const overlays = Object.values(st.project.overlays);
  expect(overlays.some((o) => o.kind === "step")).toBe(true);
  expect(overlays.some((o) => o.text === "Stage B output filter cap")).toBe(true);
  const author = st.project.provenance[overlays[0]!.uuid]!.createdBy;
  expect(author).toMatchObject({ kind: "agent", model: "test-model", provider: "vitest (not an AI)", onBehalfOf: "Ben" });
  expect((author as { id: string }).id).toMatch(/^zhinu-test-client-/);
  const history = await viewer.call("query.history", {});
  expect(history.find((b) => b.actor.kind === "agent")!.changes.some((c) => c.why === "show how the input reaches stage B")).toBe(true);

  // Tidy up only removes the agent's own overlays.
  await call("clear_my_overlays");
  expect(Object.keys((await viewer.call("state.get", {}))!.project.overlays)).toHaveLength(0);
  viewer.close();
});

it("shows red and black probes (D0067)", async () => {
  expect((await call("open_cell", { id: "fixture/reused_sheet" })).text).toContain("Opened");
  const r = await call("show_probe", { red: "C101.2", black: "R1", instrument: "dc_volts", expected: { value: 2.5, tolerance: 0.1, unit: "V" }, conditions: ["powered"] });
  // Since batch 28 S (show_probe is a one-step card, step-tools.ts) a whole part is refused before anything shows.
  expect(r.text).toMatch(/Nothing was shown or kept[\s\S]*R1: a probe goes on a pin/);
  const ok = await call("show_probe", { red: "C101.2", black: "R1.2", instrument: "dc_volts", expected: { value: 2.5, tolerance: 0.1, unit: "V" }, conditions: ["powered"] });
  expect(ok.text.startsWith("Showing the red probe on C101.2 and the black on R1.2 (dc_volts, expect 2.5 V ±10 %, powered).")).toBe(true);
  // Since batch 28 S it is a one-step card: it says which step shows and where (S dropped D0071's "Nobody is viewing"
  // / "no layout yet" line: flagged to the coordinator).
  expect(ok.text).toMatch(/Showing step 1 of 1 \(red probe on fixture\/reused_sheet/);
  const viewer = await connectSession(url, { kind: "human", id: "Ben" }, WebSocket as never);
  const probes = Object.values((await viewer.call("state.get", {}))!.project.overlays).filter((o) => o.kind === "probe");
  expect(probes.map((o) => o.probe!.polarity).sort()).toEqual(["black", "red"]);
  // D0491 (e10): it says what it removed and what is still up, never a bare "Cleared".
  expect((await call("clear_probes")).text).toMatch(/^Removed 2 probes\. Nothing of that kind is showing now\./);
  expect(Object.values((await viewer.call("state.get", {}))!.project.overlays).filter((o) => o.kind === "probe")).toHaveLength(0);
  viewer.close();
});

it("explains clearly when something doesn't exist", async () => {
  const r = await call("highlight", { targets: ["R999"] });
  expect(r.isError).toBe(true);
  expect(r.text).toMatch(/Nothing called "R999"/);
});
