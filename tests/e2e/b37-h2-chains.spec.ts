/**
 * Batch 37 H2 (Qixi Q0038): a signal chain written by an agent; a walkthrough plays the chain forward and follows it when
 * the chain is rewritten. Since batch 38 b9 (Qixi Q0047) the part's card shows only the basics: no chain section; the
 * chain is on the part's Knowledge wiki page (tests/e2e/b38-b9-basic-cards.spec.ts, b38-b6-knowledge-wiki.spec.ts).
 */
import { expect, test } from "@playwright/test";
import { type Actor, type ChainNode, computeNetlist, connectSession, draftFromTrace, type Project, type SessionClient, tracePath } from "@zhinu/core";

const RPC = `ws://localhost:${process.env["ZHINU_E2E_PORT"] ?? 5190}/rpc`;
const ben: Actor = { kind: "human", id: "Ben" };
const author: Actor = { kind: "agent", id: "e2e-h2-author", model: "test-model", provider: "playwright (not an AI)", onBehalfOf: "Ben" };

let me: SessionClient, ai: SessionClient;
let chain: string | undefined, walk: string | undefined;

test.afterEach(async () => {
  // Leave the fixture as it was: the walkthrough and the chain go (a person may remove any).
  if (walk) await me.call("dispatch", { commands: [{ type: "walkthrough.remove", args: { uuid: walk } }] as never }).catch(() => undefined);
  if (chain) await me.call("dispatch", { commands: [{ type: "chain.remove", args: { id: chain } }] as never }).catch(() => undefined);
  chain = walk = undefined;
  ai?.close();
  me?.close();
});

const project = async (c: SessionClient) => (await c.call("state.get", {}))!.project as Project;

test("a chain's walkthrough follows the chain; the part's card has no chain section", async ({ page }) => {
  me = await connectSession(RPC, ben, WebSocket as never);
  await me.call("cell.open", { id: "fixture/rc_filter" });
  ai = await connectSession(RPC, author, WebSocket as never);
  // The agent's way (chain_write): trace R1.1 → R1.2, the draft finds C1 as a side part; two stages.
  const p = await project(ai);
  const t = tracePath(computeNetlist(p).nets, "R1.1", "R1.2")!;
  const d = draftFromTrace(p, { chain: "signal", title: "RC low-pass", text: "IN through R1 to OUT, C1 to ground.", steps: t.steps });
  expect(d.side.map((s) => s.alias)).toEqual(["C1"]);
  const stages = [{ id: "h2-in", name: "input", from: 0, to: 2, text: "The signal enters on R1." }, { id: "h2-out", name: "output", from: 3, to: d.path.length - 1, text: "C1 rolls off the top end." }];
  chain = (await ai.call("dispatch", { commands: [{ type: "chain.write", args: { chain: d.chain, title: d.title, text: d.text, path: d.path, side: d.side, branches: [], stages } }] as never })).created[0]!;

  await page.goto("/?design=fixture/rc_filter");
  await expect(page.locator(".conn-live")).toBeVisible();
  await expect(page.locator('.app:is([data-design="fixture/rc_filter"], [data-design="rc_filter"])')).toBeVisible({ timeout: 15_000 });
  await expect(page.locator("canvas.viewer").first()).toHaveAttribute("data-view", /scale/);
  await page.locator("canvas.viewer").first().click({ position: { x: 5, y: 5 } });
  await page.keyboard.press("Control+f");
  const find = page.locator('[role="listbox"][aria-label="Matches"]');
  await page.locator(".win-find-field input:focus").fill("C1");
  await expect(find.getByRole("option").first()).toContainText("C1");
  await page.keyboard.press("Enter");
  const card = page.locator(".panel.info", { has: page.locator("h2", { hasText: "C1" }) });
  await expect(card).toBeVisible();
  // Only the basics on the card (Qixi Q0047): no chain section, one Knowledge link.
  await expect(card.locator(".chain")).toHaveCount(0);
  await expect(card.getByTestId("card-knowledge")).toHaveText("Knowledge");

  // A walkthrough plays it forward: one step per stage; rewriting the chain rewrites the steps.
  walk = (await ai.call("dispatch", { commands: [{ type: "chain.walkthrough", args: { chain } }] as never })).created[0]!;
  expect((await project(me)).walkthroughs[walk]!.steps.map((s) => s.title)).toEqual(["1. input", "2. output"]);
  const node = (await project(ai)).knowledgeNodes![chain] as ChainNode;
  await ai.call("dispatch", { commands: [{ type: "chain.write", args: { id: chain, chain: node.chain, title: node.title, text: node.text, path: node.path, side: node.side ?? [], branches: [], stages: [{ id: "h2-all", name: "low-pass", from: 0, to: node.path.length - 1 }] } }] as never });
  await expect.poll(async () => (await project(me)).walkthroughs[walk!]!.steps.map((s) => s.title)).toEqual(["1. low-pass"]);
});
