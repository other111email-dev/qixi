/**
 * Batch 37 v1 (Qixi Q0040): who verified a fact, people and models, a person's word final; "Verify with another model"
 * is offered for items no person has settled (the test server has a fake model set up). Since batch 38 b9 (Qixi Q0047)
 * both are in the part's Knowledge wiki page's Page information, one click from its card (the card shows only the basics).
 */
import { expect, test } from "@playwright/test";
import { TOOLS, type ToolContext } from "@zhinu/agent";
import { type Actor, connectSession, type Prefs, type SessionClient } from "@zhinu/core";

const RPC = `ws://localhost:${process.env["ZHINU_E2E_PORT"] ?? 5190}/rpc`;
const ben: Actor = { kind: "human", id: "Ben" };
const author: Actor = { kind: "agent", id: "e2e-v1-author", model: "test-model", provider: "playwright (not an AI)", onBehalfOf: "Ben" };
const checker: Actor = { kind: "agent", id: "e2e-v1-checker", model: "second-model", provider: "playwright (not an AI)", onBehalfOf: "Ben" };

let me: SessionClient, ai: SessionClient, second: SessionClient;
let prefsBefore: Prefs | undefined;
const made: string[] = [];

test.afterEach(async () => {
  // Leave the knowledge base as it was: the test's cell goes, the prefs come back.
  if (me && made.length) await me.call("files.delete", { paths: [...made], root: "kb", why: "b37-v1 spec cleanup", confirm: true }).catch((e: unknown) => console.warn(`b37-v1 cleanup: ${(e as Error).message}`));
  made.length = 0;
  if (me && prefsBefore) await me.call("prefs.set", { prefs: { workspace: prefsBefore.workspace ?? { zhinu: [] }, recent: prefsBefore.recent ?? { zhinu: [] } } as Prefs }).catch(() => undefined);
  ai?.close();
  second?.close();
  me?.close();
});

const run = (name: string, args: unknown, s: SessionClient) => {
  const t = TOOLS.find((x) => x.name === name)!;
  const ctx: ToolContext = { call: (m, p) => s.call(m, p), project: async () => (await s.call("state.get", {}))?.project };
  return t.run(t.input.parse(args) as never, ctx);
};

test("the part's wiki page says who verified: a model, then a person over it; Verify with another model until a person settles it", async ({ page }) => {
  me = await connectSession(RPC, ben, WebSocket as never);
  ai = await connectSession(RPC, author, WebSocket as never);
  second = await connectSession(RPC, checker, WebSocket as never);
  prefsBefore = await me.call("prefs.get", {});
  const name = `v1-verify-${Date.now().toString(36)}`;
  const { designId } = await me.call("cell.create", { name });
  await me.call("cell.open", { id: designId });
  await ai.call("cell.open", { id: designId });
  await second.call("cell.open", { id: designId });
  const placed = await run("place_part", { part: "Device:R", value: "10k", at: { x: 50.8, y: 50.8 } }, ai);
  test.skip(/Error|not found|isn't/.test(String(placed)) && !/Placed R1/.test(String(placed)), `KiCad's Device:R isn't here: ${String(placed).slice(0, 120)}`);
  const r1 = Object.values((await me.call("state.get", {}))!.project.sheets).flatMap((d) => d.symbols).find((s) => s.annotations[0]?.reference === "R1")!;
  const fact = (await ai.call("dispatch", { commands: [{ type: "knowledge.add", args: { target: { type: "symbol", id: r1.uuid }, kind: "role", text: "Series resistor of the RC low-pass" } }] as never })).created[0]!;
  // The author's own model can't verify it; another model can.
  await expect(ai.call("dispatch", { commands: [{ type: "provenance.verify", args: { target: fact } }] as never })).rejects.toThrow(/own work/);
  await second.call("dispatch", { commands: [{ type: "provenance.verify", args: { target: fact, how: "re-derived", note: "R1 feeds C1: the series arm" } }] as never });
  made.push((await me.call("knowledge.wiki", {})).dir.split("/").slice(0, 2).join("/"));
  await me.call("prefs.set", { prefs: { workspace: { zhinu: [designId] } } as Prefs });

  await page.goto(`/?design=${encodeURIComponent(designId)}`);
  await expect(page.locator(".conn-live")).toBeVisible({ timeout: 30_000 });
  await expect(page.locator(`.app[data-design="${designId}"]`)).toBeVisible({ timeout: 30_000 });
  await expect(page.locator("canvas.viewer").first()).toHaveAttribute("data-view", /scale/);
  await page.locator("canvas.viewer").first().click({ position: { x: 5, y: 5 } });
  await page.keyboard.press("Control+f");
  const find = page.locator('[role="listbox"][aria-label="Matches"]');
  await page.locator(".win-find-field input:focus").fill("R1");
  await expect(find.getByRole("option").first()).toContainText("R1");
  await page.keyboard.press("Enter");
  const card = page.locator(".panel.info", { has: page.locator("h2", { hasText: /^R1$/ }) });
  await expect(card).toBeVisible();
  await card.getByTestId("card-knowledge").click();
  const wiki = page.locator(".wiki");
  await expect(wiki.locator(".wiki-art h2")).toHaveText("R1", { timeout: 30_000 });
  await wiki.getByRole("link", { name: "Page information" }).click();
  const row = wiki.locator(".wiki-hist tr", { hasText: "Series resistor of the RC low-pass" });
  await expect(row).toContainText("verified by second-model (a model)");
  await expect(row).toContainText("no person yet");
  // The test server has a (fake) chat model set up, so a second look is offered for the item no person settled.
  // (Not pressed: it would call the model. The session side is tested with a stub provider in verify-model.test.ts.)
  await expect(wiki.getByRole("button", { name: "Verify with another model" })).toBeVisible();

  // A person disputes: their word stands over the model's verified; nothing left for another model here.
  await me.call("dispatch", { commands: [{ type: "provenance.dispute", args: { target: fact, note: "it's the output side" } }] as never });
  await expect(row).toContainText("disputed by Ben", { timeout: 15_000 });
  await expect(wiki.getByRole("button", { name: "Verify with another model" })).toHaveCount(0);
});
