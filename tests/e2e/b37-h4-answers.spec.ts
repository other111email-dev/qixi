/**
 * Batch 37 H4 (Qixi Q0039): a technician question answered from a template in the Faults window, rendered by code from
 * the chain walked back with the expected reading recorded on it; Show puts the probe on that step's net, Show all on
 * every step's.
 */
import { expect, test } from "@playwright/test";
import { type Actor, computeNetlist, connectSession, draftFromTrace, type Project, resolveDraft, type SessionClient, tracePath } from "@zhinu/core";
import { addonsOn, offReason } from "./features.ts";
import { openFaults } from "./open-window.ts";

test.skip(!addonsOn("answers"), offReason("answers"));

const RPC = `ws://localhost:${process.env["ZHINU_E2E_PORT"] ?? 5190}/rpc`;
const ben: Actor = { kind: "human", id: "Ben" };
const author: Actor = { kind: "agent", id: "e2e-h4-author", model: "test-model", provider: "playwright (not an AI)", onBehalfOf: "Ben" };
const TEMPLATE = "answer-template:e2e-h4-no-output";

let me: SessionClient, ai: SessionClient;
let chain: string | undefined, fact: string | undefined;

test.afterEach(async () => {
  // Leave the fixture as it was: probes, the reading, the template (retired: a person's word) and the chain go.
  await me.call("dispatch", { commands: [{ type: "probe.clear", args: {} }] as never }).catch(() => undefined);
  if (fact) await ai.call("dispatch", { commands: [{ type: "knowledge.remove", args: { uuid: fact } }] as never }).catch(() => undefined);
  await me.call("dispatch", { commands: [{ type: "knowledge.node.status", args: { id: TEMPLATE, status: "retired", why: "e2e clean-up" } }] as never }).catch(() => undefined);
  if (chain) await me.call("dispatch", { commands: [{ type: "chain.remove", args: { id: chain } }] as never }).catch(() => undefined);
  chain = fact = undefined;
  ai?.close();
  me?.close();
});

const project = async (c: SessionClient) => (await c.call("state.get", {}))!.project as Project;
const probes = async (c: SessionClient) => Object.values((await project(c)).overlays).filter((o) => o.kind === "probe").map((o) => `${o.probe!.polarity}:${o.anchor.type === "net" ? o.anchor.name : "?"}`).sort();

test("a technician question answered from a template, with Show on its probe steps", async ({ page }) => {
  me = await connectSession(RPC, ben, WebSocket as never);
  await me.call("cell.open", { id: "fixture/rc_filter" });
  ai = await connectSession(RPC, author, WebSocket as never);
  const p = await project(ai);
  const t = tracePath(computeNetlist(p).nets, "R1.1", "R1.2")!;
  const d = draftFromTrace(p, { chain: "signal", title: "RC low-pass", text: "IN through R1 to OUT.", steps: t.steps });
  const steps = resolveDraft(p, d.path);
  // input: up to R1's input net; filter: R1 and the net after it; output: the end pin.
  const firstNet = steps.findIndex((s) => s.kind === "net");
  const lastNet = steps.map((s) => s.kind).lastIndexOf("net");
  expect(lastNet).toBeGreaterThan(firstNet);
  expect(lastNet).toBeLessThan(d.path.length - 1);
  const stages = [{ id: "h4-in", name: "input", from: 0, to: firstNet }, { id: "h4-mid", name: "filter", from: firstNet + 1, to: lastNet }, { id: "h4-out", name: "output", from: lastNet + 1, to: d.path.length - 1 }];
  chain = (await ai.call("dispatch", { commands: [{ type: "chain.write", args: { chain: d.chain, title: d.title, text: d.text, path: d.path, side: d.side, branches: [], stages } }] as never })).created[0]!;
  const inNet = steps[firstNet]!.name!, outNet = steps[lastNet]!.name!;
  fact = (await ai.call("dispatch", { commands: [{ type: "knowledge.add", args: { target: { type: "net", name: inNet }, kind: "expected", text: "the generator's level", expected: { quantity: "AC voltage", unit: "V", nominal: 1, method: "calculated" } } }] as never })).created[0]!;
  await me.call("dispatch", { commands: [{ type: "answer.template.write", args: { id: TEMPLATE, title: "No output", chain, question: "no output at {stage}", intro: "No output at {stage}: walk back along {chain}.", step: "{n}. Measure {net} ({probeStage}): expect {expected}. If right, look in {nextStage}.", causes: "Then the fault is in {causeStage}: {causes}." } }] as never });

  await page.goto("/?design=fixture/rc_filter");
  await expect(page.locator(".conn-live")).toBeVisible();
  await expect(page.locator('.app:is([data-design="fixture/rc_filter"], [data-design="rc_filter"])')).toBeVisible({ timeout: 15_000 });
  await openFaults(page);
  const box = page.getByRole("region", { name: "Technician answers" }).or(page.locator('section[aria-label="Technician answers"]')).first();
  await expect(box).toBeVisible();
  await box.getByLabel("Technician question").fill("No output at output?");
  await box.getByRole("button", { name: "Answer" }).click();
  const answer = box.locator('[aria-label="Answer"]');
  await expect(answer).toContainText('From template "No output" on RC low-pass, stage output');
  const items = answer.getByRole("list", { name: "Probe steps" }).getByRole("listitem");
  await expect(items).toHaveCount(3);
  // Nothing recorded on the filter's output: no number shown for it (none invented).
  await expect(items.first()).toContainText(`1. Measure ${outNet.replace(/^\//, "")} (filter): expect no expected reading recorded. If right, look in output.`);
  await expect(items.nth(1)).toContainText(`2. Measure ${inNet.replace(/^\//, "")} (input): expect 1 V (the generator's level). If right, look in filter.`);
  await expect(items.nth(2)).toContainText("3. Then the fault is in input");
  await page.screenshot({ path: "shots/batch-37/H4-shots/answer.png" });

  // Show: the red probe on the step's net, the black one on ground (the layout and 3D follow the net anchors).
  await items.nth(1).getByRole("button", { name: "Show step 2" }).click();
  await expect.poll(() => probes(me)).toEqual([`black:GND`, `red:${inNet}`].sort());
  await page.screenshot({ path: "shots/batch-37/H4-shots/answer-show.png" });
  // Show all: both probe steps' points at once.
  await answer.getByRole("button", { name: "Show all" }).click();
  await expect.poll(() => probes(me)).toEqual([`black:GND`, `black:GND`, `red:${inNet}`, `red:${outNet}`].sort());
});
