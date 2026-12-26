/**
 * The Simulation window keeps its notes short (D0158; under the Data View since batch 31 f12, D0504, which dropped
 * the old panel's file crumbs: a test's name opens its file): notes are one line per kind whose Ask sends a prepared question to the chat (a
 * scripted OpenAI-compatible stand-in plays the model: no real AI) or, with
 * no model chosen, shows the details in place. The run notes need ngspice.
 */
import { byCell } from "./cell-id.ts";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { expect, type Page, test } from "@playwright/test";
import { type Actor, connectSession, newSimText, type Prefs } from "@zhinu/core";
import { removeNewChats } from "./chat-clean.ts";
import { HAS_KICAD_SYMBOLS, NO_KICAD_SYMBOLS } from "./standalone.ts";

// This spec sends to a model: its chats go after each test, so the next spec on the worker opens no leftover chat (s3).
removeNewChats();

const RPC = `ws://localhost:${process.env["ZHINU_E2E_PORT"] ?? 5190}/rpc`;
const ben: Actor = { kind: "human", id: "Ben" };

const asked: string[] = [];
let model: Server, modelUrl = "";
test.beforeAll(async () => {
  model = createServer((req, res) => {
    if (req.url === "/v1/models") return res.end(JSON.stringify({ data: [{ id: "fake-text" }] }));
    let body = "";
    req.on("data", (c) => (body += c));
    req.on("end", () => {
      const b = JSON.parse(body) as { messages: { role: string; content: unknown }[] };
      const last = b.messages.at(-1)!;
      asked.push(typeof last.content === "string" ? last.content : JSON.stringify(last.content));
      res.setHeader("content-type", "application/json");
      res.end(JSON.stringify({ choices: [{ message: { content: "The heater nets only reach the tube's heater, which has no model." } }] }));
    });
  });
  await new Promise<void>((r) => model.listen(0, "127.0.0.1", r));
  modelUrl = `http://127.0.0.1:${(model.address() as AddressInfo).port}/v1`;
});
// Other specs expect no chat model: put it back.
test.afterAll(async () => {
  model.close();
  const c = await connectSession(RPC, ben, WebSocket as never);
  await c.call("chat.configure", { config: { provider: "openai-compatible", model: "", baseUrl: "http://localhost:11434/v1" } });
  c.close();
});

// Every connection a test opens is closed after it, even when it fails or skips (batch-6 A); Recent and the Workspace
// go back as they were (importing and opening cells adds to them).
const opened: import("@zhinu/core").SessionClient[] = [];
let prefsBefore: Prefs | undefined;
test.afterEach(async () => {
  if (opened[0] && prefsBefore) await opened[0].call("prefs.set", { prefs: { workspace: prefsBefore.workspace ?? { cells: [] }, recent: prefsBefore.recent ?? { zhinu: [] } } as Prefs }).catch(() => undefined);
  prefsBefore = undefined;
  for (const c of opened.splice(0)) c.close();
});

async function openDesign(page: Page, id: string) {
  const c = await connectSession(RPC, ben, WebSocket as never);
  opened.push(c);
  await c.call("cell.open", { id });
  await page.goto(`/?design=${id}`);
  await expect(page.locator(".conn-live")).toBeVisible();
  await expect(page.locator(`.app${byCell("data-design", id)}`)).toBeVisible({ timeout: 15_000 });
  return c;
}

test("notes are one line per kind; Ask shows the details without a model and sends a prepared question with one (D0158)", async ({ page }) => {
  // A copy of the tube cell in the knowledge base (a cell needs a folder there to have a simulation view, Q0016).
  const c = await connectSession(RPC, ben, WebSocket as never);
  opened.push(c);
  prefsBefore ??= await c.call("prefs.get", {});
  const status = await c.call("sim.status", {});
  test.skip(!status.available, "ngspice isn't installed");
  await c.call("cell.open", { id: "fixture/sim_tube" });
  const { designId } = await c.call("cell.importProject", { name: `sim-notes-tube-${Date.now().toString(36)}`, project: (await c.call("state.get", {}))!.project, ref: "simulate-notes e2e" });
  await c.call("cell.open", { id: designId });
  const base = newSimText("op");
  await c.call("dispatch", { commands: { type: "sim.file.write", args: { name: "op", text: base } } as never });
  await c.call("sim.setup.edit", { ops: [{ op: "test.set", test: { name: "op" } }], why: "e2e" });
  await openDesign(page, designId);
  await page.getByRole("button", { name: "Simulate", exact: true }).click();
  const panel = page.locator(".simw");
  await panel.getByRole("toolbar", { name: "Run" }).getByRole("button", { name: "Run", exact: true }).click();
  await expect(panel.getByLabel("History")).toContainText("1 point", { timeout: 20_000 });

  const stand = panel.getByRole("note", { name: "Stand-in models" });
  await expect(stand).toContainText("J1, J2 use stand-in models Ask");
  await expect(stand.getByRole("button", { name: "J1: show it on the schematic" })).toBeVisible();
  const dc = panel.getByRole("note", { name: "No DC path to ground" });
  await expect(dc).toContainText(/have no DC path, tied to ground through 1 GΩ Ask$/);
  // No more of the old paragraphs, and the keep-raw line is gone from the panel.
  await expect(panel).not.toContainText("you may want to inspect these");
  await expect(panel.getByLabel("Runs per simulation that keep their raw results")).toHaveCount(0);

  // No model: Ask shows the details here.
  await dc.getByRole("button", { name: "Ask" }).click();
  await expect(panel.getByLabel("No DC path to ground: details")).toContainText(/\/HTR1.*R_ZHINU_DC1 in circuit\.cir/);

  // With a model: Ask sends the prepared question, with the nets and the R_ZHINU_DC names, to the chat.
  await c.call("chat.configure", { config: { provider: "openai-compatible", baseUrl: modelUrl, model: "fake-text" } });
  await page.reload();
  await expect(page.locator(".conn-live")).toBeVisible();
  // The layout comes back with the Simulation window open (on its own cell); open it if it isn't.
  if (!(await panel.isVisible())) await page.getByRole("button", { name: "Simulate", exact: true }).click();
  await panel.getByRole("note", { name: "No DC path to ground" }).getByRole("button", { name: "Ask" }).click();
  const chat = page.locator(".chat");
  await expect(chat.locator(".msg-user").last()).toContainText(/no DC path to ground: .*\/HTR1.*R_ZHINU_DC1/, { timeout: 15_000 });
  await expect(chat).toContainText("The heater nets only reach the tube's heater", { timeout: 15_000 });
  expect(asked.join("\n")).toMatch(/R_ZHINU_DC1/);
  await expect(panel.getByLabel("No DC path to ground: details")).toHaveCount(0);
});

test("a long list of parts is cut short with … N more, which lists them all (Ben, 2026-11-22)", async ({ page }) => {
  test.skip(!HAS_KICAD_SYMBOLS, NO_KICAD_SYMBOLS);
  // A copy of the op-amp design with five more op-amps that have no model (fixtures stay clean),
  // stacked on U1 so their pins share its nets (a part with fewer than two connected pins is inert, D0124).
  const c = await connectSession(RPC, ben, WebSocket as never);
  opened.push(c);
  prefsBefore ??= await c.call("prefs.get", {});
  await c.call("cell.open", { id: "fixture/sim_opamp" });
  const project = (await c.call("state.get", {}))!.project;
  const { designId } = await c.call("cell.importProject", { name: `sim-notes-many-${Date.now().toString(36)}`, project, ref: "simulate-notes e2e" });
  await c.call("cell.open", { id: designId });
  const root = (await c.call("state.get", {}))!.project.rootFile;
  const u1 = Object.values(project.sheets).flatMap((d) => d.symbols).find((s) => s.annotations[0]!.reference === "U1")!;
  const lib = await c.call("library.get", { libId: u1.libId });
  await c.call("dispatch", { commands: [2, 3, 4, 5, 6].map((i) => ({ type: "symbol.place", args: { sheet: root, libSymbol: lib.symbol, kicad: lib.kicad, at: u1.at, reference: `U${i}` } })) as never });
  await openDesign(page, designId);
  await page.getByRole("button", { name: "Simulate", exact: true }).click();
  const note = page.locator(".simw").getByRole("note", { name: "Parts left out" });
  // Six parts: three named, then the rest behind "… 3 more".
  await expect(note).toContainText(/^\S+, \S+, \S+ … 3 more have no model, left out Ask$/, { timeout: 15_000 });
  await note.getByRole("button", { name: "… 3 more" }).click();
  await expect(note.getByLabel("Parts left out: details")).toContainText("U6");
});
