/**
 * The Phase 4 demo (D0086, D0087), through the chat commands (D0137): select
 * C1 and Ask about C1 (no model: /why) to see the facts it inherits from its "decoupling" group
 * with where they came from; change C1's value and those facts show as out of
 * date, on the schematic and in /why; /check lists them; re-confirm one as a
 * person with /still-right.
 */
import { expect, type Page, test } from "@playwright/test";
import { type Actor, connectSession, shortId } from "@zhinu/core";

const RPC = `ws://localhost:${process.env["ZHINU_E2E_PORT"] ?? 5190}/rpc`;
const ben: Actor = { kind: "human", id: "Ben" };
/** Type a chat command (D0137) in the chat's message box and send it. */
async function say(page: Page, text: string) {
  const box = page.locator(".chat").getByLabel("Message");
  await box.fill(text);
  await box.press("Enter");
}
/** The chat's latest answer. */
const lastReply = (page: Page) => page.locator(".chat .msg.msg-ai:not(.chat-welcome)").last();
const agent: Actor = { kind: "agent", id: "e2e-knowledge", model: "test-model", provider: "playwright (not an AI)", onBehalfOf: "Ben" };

test("C1 inherits its decoupling group's facts; a value change marks them out of date", async ({ page }) => {
  const me = await connectSession(RPC, ben, WebSocket as never);
  await me.call("cell.open", { id: "fixture/rc_filter" });
  const ai = await connectSession(RPC, agent, WebSocket as never);
  const c1 = Object.values((await me.call("state.get", {}))!.project.sheets).flatMap((d) => d.symbols).find((s) => s.fields.Reference === "C1")!;
  const value = c1.fields.Value!;
  const group = (await ai.call("dispatch", { commands: [{ type: "knowledge.group.create", args: { name: "OUT decoupling", kind: "decoupling", members: [{ type: "symbol", id: c1.uuid }] } }] as never })).created[0]!;
  const [role, volts] = (
    await ai.call("dispatch", {
      commands: [
        { type: "knowledge.add", args: { target: { type: "group", id: group }, kind: "role", text: "Shunts high frequencies on OUT to ground", sources: ["RC filter theory"] } },
        { type: "knowledge.add", args: { target: { type: "group", id: group }, kind: "expected", text: "0 V DC with no input", expected: { quantity: "DC voltage", unit: "V", nominal: 0, method: "calculated" } } },
      ] as never,
      why: "explaining the filter",
    })
  ).created as [string, string];

  try {
    await page.goto("/?design=fixture/rc_filter");
    await expect(page.locator(".conn-live")).toBeVisible();
    await expect(page.locator('.app:is([data-design="fixture/rc_filter"], [data-design="rc_filter"])')).toBeVisible({ timeout: 15_000 });
    await expect(page.locator("canvas.viewer").first()).toHaveAttribute("data-view", /scale/);

    // Select C1 (Find) and press "Ask about C1" on its quiet info card: with no model the chat answers with /why (D0210).
    await page.locator("canvas.viewer").first().click({ position: { x: 5, y: 5 } });
    await page.keyboard.press("Control+f");
    // Ctrl+F focuses the find in the front window's bar (D0458); its matches list under it.
    const find = page.locator('[role="listbox"][aria-label="Matches"]');
    await page.locator(".win-find-field input:focus").fill("C1");
    await expect(find.getByRole("option").first()).toContainText("C1");
    await page.keyboard.press("Enter");
    const card = page.locator(".panel.info", { has: page.locator("h2", { hasText: "C1" }) });
    await expect(card).toBeVisible();
    await card.getByRole("button", { name: "Ask about C1", exact: true }).click();
    const reply = lastReply(page);
    await expect(reply).toContainText("C1: 0 own, 2 inherited");
    await expect(reply).toContainText("in group OUT decoupling (decoupling) as C1");
    await expect(reply).toContainText('From group "OUT decoupling"');
    await expect(reply).toContainText(`${shortId(role)} role: Shunts high frequencies on OUT to ground`);
    await expect(reply).toContainText("unverified · AI");
    // Why it is here, under each fact.
    await expect(reply).toContainText('Inherited from group "OUT decoupling" (decoupling): C1 is one of its 1 members');
    await expect(reply).toContainText("Reason given: explaining the filter");

    // Change C1's value in the info card: its inherited facts are out of date, with what changed.
    await card.getByRole("button", { name: /^Fields/ }).click();
    const field = card.getByLabel("Value");
    await field.fill("1u");
    await field.press("Enter");
    // On the schematic: no marker per part any more, one line that counts them (D0229); the card's status line says so too.
    await expect(page.locator(".note-pill", { hasText: "out of date" })).toHaveCount(0);
    const line = page.getByRole("button", { name: "2 facts out of date · /stale" });
    await expect(line).toBeVisible();
    await card.getByRole("status").getByRole("button", { name: "2 out of date" }).click();
    // The card lists them short: first sentence and what changed, with Still right / Retire.
    const list = card.getByRole("list", { name: "Out of date" });
    await expect(list.getByRole("listitem")).toHaveCount(2);
    await expect(list).toContainText(`Shunts high frequencies on OUT to ground · C1: value now 1u (was ${value})`);
    // Still right on the expected value, as Ben (knowledge.reconfirm): verified by him, one fact left.
    await list.getByRole("listitem").filter({ hasText: "0 V DC with no input" }).getByRole("button", { name: "Still right" }).click();
    await expect.poll(async () => (await me.call("state.get", {}))!.project.provenance[volts]!.verification.history.at(-1)?.by).toBe("Ben");
    await expect(list.getByRole("listitem")).toHaveCount(1);
    // The sheet's line runs /stale: the full list with short reasons and ids.
    await page.getByRole("button", { name: "1 fact out of date · /stale" }).click();
    await expect(lastReply(page)).toContainText(`${shortId(role)} Shunts high frequencies on OUT to ground — C1: value now 1u (was ${value})`);
    await say(page, "/why C1");
    await expect(lastReply(page)).toContainText(`out of date: C1: value changed: ${value} → 1u`);

    // The release check lists them.
    await say(page, "/check");
    await expect(lastReply(page)).toContainText("Release check:");
    await expect(lastReply(page)).toContainText(`"Shunts high frequencies on OUT to ground": C1: value changed: ${value} → 1u`);

    // Ben re-confirms the role: up to date again, verified by him.
    await say(page, `/still-right ${shortId(role)}`);
    await expect(page.locator(".chat .msg-info").last()).toHaveText(`Re-confirmed ${shortId(role)}: up to date again, verified by you.`);
    await expect.poll(async () => (await me.call("state.get", {}))!.project.provenance[role]!.verification.history.at(-1)?.by).toBe("Ben");
    await expect(page.getByRole("button", { name: /facts? out of date · \/stale/ })).toHaveCount(0);
    await say(page, "/check");
    await expect(lastReply(page)).toContainText("Release check:");
    await expect(lastReply(page)).not.toContainText("Shunts high frequencies");
    await say(page, "/why C1");
    await expect(lastReply(page)).toContainText(`${shortId(role)} role: Shunts high frequencies on OUT to ground — verified · AI`);
  } finally {
    // Leave the fixture as it was for the other tests.
    await me.call("dispatch", { commands: [{ type: "symbol.setField", args: { uuid: c1.uuid, name: "Value", value } }, { type: "knowledge.group.remove", args: { uuid: group } }] as never });
    ai.close();
    me.close();
  }
});

test("nested groups (D0106): put a group inside another with /group in the chat; C1 shows the chain", async ({ page }) => {
  const me = await connectSession(RPC, ben, WebSocket as never);
  await me.call("cell.open", { id: "fixture/rc_filter" });
  const c1 = Object.values((await me.call("state.get", {}))!.project.sheets).flatMap((d) => d.symbols).find((s) => s.fields.Reference === "C1")!;
  const [outer, inner] = (
    await me.call("dispatch", {
      commands: [
        { type: "knowledge.group.create", args: { name: "RC filter", kind: "RC low-pass" } },
        { type: "knowledge.group.create", args: { name: "Shunt C", kind: "capacitor", members: [{ type: "symbol", id: c1.uuid }] } },
      ] as never,
    })
  ).created as [string, string];
  await me.call("dispatch", { commands: [{ type: "knowledge.add", args: { target: { type: "group", id: outer }, kind: "role", text: "Low-pass at 1/(2πRC)" } }] as never });

  try {
    await page.goto("/?design=fixture/rc_filter");
    await expect(page.locator(".conn-live")).toBeVisible();
    await expect(page.locator('.app:is([data-design="fixture/rc_filter"], [data-design="rc_filter"])')).toBeVisible({ timeout: 15_000 });
    await expect(page.locator("canvas.viewer").first()).toHaveAttribute("data-view", /scale/);
    await page.locator("canvas.viewer").first().click({ position: { x: 5, y: 5 } });
    await page.keyboard.press("Control+f");
    // Ctrl+F focuses the find in the front window's bar (D0458); its matches list under it.
    const find = page.locator('[role="listbox"][aria-label="Matches"]');
    await page.locator(".win-find-field input:focus").fill("C1");
    await expect(find.getByRole("option").first()).toContainText("C1");
    await page.keyboard.press("Enter");
    const card = page.locator(".panel.info", { has: page.locator("h2", { hasText: "C1" }) });
    await card.getByRole("button", { name: "Ask about C1", exact: true }).click();
    await expect(lastReply(page)).toContainText("C1: 0 own, 0 inherited");
    await expect(lastReply(page)).toContainText("in group Shunt C (capacitor) as C1");

    // Put "Shunt C" inside "RC filter", typed in the chat.
    await say(page, '/group "Shunt C" in "RC filter"');
    await expect(page.locator(".chat .msg-info").last()).toContainText('"Shunt C" is now inside "RC filter".');
    await expect.poll(async () => (await me.call("state.get", {}))!.project.groups[inner]!.parent).toBe(outer);
    await say(page, "/why group: Shunt C");
    await expect(lastReply(page)).toContainText("group Shunt C");
    await expect(lastReply(page)).toContainText("0 own, 1 inherited");
    await expect(lastReply(page)).toContainText('Inside group "RC filter".');

    // Back to C1: the fact comes through both levels, and the reason says so.
    await card.getByRole("button", { name: "Ask about C1", exact: true }).click();
    const reply = lastReply(page);
    await expect(reply).toContainText("C1: 0 own, 1 inherited");
    await expect(reply).toContainText("in group RC filter (RC low-pass) via C1 → Shunt C → RC filter");
    await expect(reply).toContainText('From group "RC filter"');
    await expect(reply).toContainText("Low-pass at 1/(2πRC)");
    await expect(reply).toContainText("Inherited through nested groups: C1 → Shunt C → RC filter.");
  } finally {
    await me.call("dispatch", { commands: [{ type: "knowledge.group.remove", args: { uuid: inner } }, { type: "knowledge.group.remove", args: { uuid: outer } }] as never });
    me.close();
  }
});
