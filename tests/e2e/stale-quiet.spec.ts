/**
 * Out-of-date knowledge, quiet (D0229, amending D0086 §7 and D0137 §1; Ben, 2026-11-26: "Keep it, quieter"):
 * no marker per part on the sheet, one line that counts the facts; the selection's card lists its own short,
 * with Retire (knowledge.retire, as the person) and Open in knowledge base (knowledge/knowledge.jsonl at the fact, e19).
 * The line → /stale and Still right are in knowledge.spec.ts.
 */
import { expect, test } from "@playwright/test";
import { type Actor, connectSession } from "@zhinu/core";

const RPC = `ws://localhost:${process.env["ZHINU_E2E_PORT"] ?? 5190}/rpc`;
const ben: Actor = { kind: "human", id: "Ben" };
const agent: Actor = { kind: "agent", id: "e2e-stale-quiet", model: "test-model", provider: "playwright (not an AI)", onBehalfOf: "Ben" };

test("a part's out-of-date fact: no bubble, one line; Retire and Open in knowledge base on its card", async ({ page }) => {
  const me = await connectSession(RPC, ben, WebSocket as never);
  await me.call("cell.open", { id: "fixture/rc_filter" });
  const ai = await connectSession(RPC, agent, WebSocket as never);
  const r1 = Object.values((await me.call("state.get", {}))!.project.sheets).flatMap((d) => d.symbols).find((s) => s.fields.Reference === "R1")!;
  const value = r1.fields.Value!;
  const [fact] = (
    await ai.call("dispatch", {
      commands: [{ type: "knowledge.add", args: { target: { type: "symbol", id: r1.uuid }, kind: "role", text: `Sets the corner frequency with C1. At ${value} it is about right for the test signal and nothing else depends on it.` } }] as never,
      why: "explaining the filter",
    })
  ).created as [string];

  try {
    await page.goto("/?design=fixture/rc_filter");
    await expect(page.locator(".conn-live")).toBeVisible();
    await expect(page.locator('.app:is([data-design="fixture/rc_filter"], [data-design="rc_filter"])')).toBeVisible({ timeout: 15_000 });
    await expect(page.locator("canvas.viewer").first()).toHaveAttribute("data-view", /scale/);

    // Ben changes R1's value: the fact is out of date. Nothing on R1 itself, one line on the sheet.
    await me.call("dispatch", { commands: [{ type: "symbol.setField", args: { uuid: r1.uuid, name: "Value", value: "22k" } }] as never });
    await expect(page.getByRole("button", { name: "1 fact out of date · /stale" })).toBeVisible();
    await expect(page.locator(".note-pill", { hasText: "out of date" })).toHaveCount(0);
    await expect(page.locator(".note", { hasText: "Sets the corner frequency" })).toHaveCount(0);

    // Select R1: its card says "1 out of date"; opened, the fact's first sentence (whole words) and what changed.
    await page.locator("canvas.viewer").first().click({ position: { x: 5, y: 5 } });
    await page.keyboard.press("Control+f");
    // Ctrl+F focuses the find in the front window's bar (D0458); its matches list under it.
    const find = page.locator('[role="listbox"][aria-label="Matches"]');
    await page.locator(".win-find-field input:focus").fill("R1");
    await expect(find.getByRole("option").first()).toContainText("R1");
    await page.keyboard.press("Enter");
    const card = page.locator(".panel.info", { has: page.locator("h2", { hasText: "R1" }) });
    await card.getByRole("status").getByRole("button", { name: "1 out of date" }).click();
    const item = card.getByRole("list", { name: "Out of date" }).getByRole("listitem");
    await expect(item).toHaveCount(1);
    await expect(item).toContainText(`Sets the corner frequency with C1. · value now 22k (was ${value})`);
    await expect(item).not.toContainText("nothing else depends");
    // The Ask button stays the card's one main button.
    await expect(card.getByRole("button", { name: "Ask about R1", exact: true })).toBeVisible();

    // Open in knowledge base: the fact's file in the cell's knowledge (roles.jsonl for a role, Qixi Q0042), at the fact (e19).
    await item.getByRole("button", { name: "Open in knowledge base" }).click();
    await expect(page.locator(".dv-tab", { hasText: "roles.jsonl" })).toBeVisible();
    await expect(page.getByText(`{"id":"${fact}",`, { exact: false }).first()).toBeVisible(); // one node per line (e19)

    // Retire, as Ben (knowledge.retire): kept for the record, no longer counted; the sheet's line goes.
    await item.getByRole("button", { name: "Retire" }).click();
    await expect.poll(async () => (await me.call("state.get", {}))!.project.knowledge[fact]!.retired?.by).toBe("Ben");
    await expect(page.getByRole("button", { name: /out of date · \/stale/ })).toHaveCount(0);
    await expect(card.getByRole("status").getByRole("button", { name: /out of date/ })).toHaveCount(0);
  } finally {
    await me.call("dispatch", { commands: [{ type: "symbol.setField", args: { uuid: r1.uuid, name: "Value", value } }, { type: "knowledge.remove", args: { uuid: fact } }] as never }).catch(() => {});
    ai.close();
    me.close();
  }
});
