/**
 * Agent changes (Zhinü D0380, Niulang D0132; batch 17 item 18). Auto (chosen with the chat's chip): an agent
 * makes two plates, puts them in an assembly and mates them, and it ends assembled with no ✓ to click. Manual to keep
 * each: the next mate is a dashed row in Items with ✓ / ✕ (not in the item card), Keep all (N) at the top when two
 * wait. A lab supply set from the agent still waits for the person in either mode.
 * The agent is a session connection doing what the chat's tools do (no model in e2e).
 * Run: cd tests/e2e && npx playwright test -c niulang/playwright.config.ts --workers=1 auto.spec.ts
 */
import { expect, test } from "@playwright/test";
import { connectSession } from "@zhinu/core";

const PORT = Number(process.env.NIULANG_E2E_PORT ?? 5203);
type S = { call(m: string, p: unknown): Promise<unknown>; close(): void; on(e: string, f: (d: unknown) => void): () => void };
const session = (actor: Record<string, string>) => connectSession(`ws://localhost:${PORT}/rpc`, actor as never, WebSocket as never) as unknown as Promise<S>;
const AGENT = { kind: "agent", id: "e2e-auto", model: "claude-opus-5-5", provider: "anthropic (cloud)", onBehalfOf: "Ben" };
const end = (instance: string, ref: string) => ({ instance, ref });
const loaded = (page: import("@playwright/test").Page) => expect(page.getByTestId("viewer")).not.toHaveAttribute("data-loaded", "0", { timeout: 60_000 });

/** The chat's mode menu (batch 22 N): open it, pick Auto or Manual. */
async function setMode(page: import("@playwright/test").Page, mode: "Auto" | "Propose") {
  const chip = page.getByRole("button", { name: "Design changes" });
  await chip.click();
  await page.getByRole("menu", { name: "Design changes" }).getByRole("menuitemradio", { name: new RegExp(mode) }).click();
  await expect(chip).toHaveText(new RegExp(`: ${mode}`));
}

// Whatever happens in the test, the server goes back to Propose (the e2e default) for the specs after it.
test.afterEach(async () => {
  const ben = await session({ kind: "human", id: "Ben" });
  await ben.call("prefs.set", { prefs: { agentEdits: "propose" } }).catch(() => undefined);
  ben.close();
});

test("Niulang: Auto assembles with nothing to keep; Manual brings back dashed rows in Items; a supply still asks", async ({ page }) => {
  test.setTimeout(240_000);
  await page.addInitScript(() => localStorage.setItem("niulang.theme", "light"));
  await page.goto("/");
  // The e2e server starts in Manual mode (ZHINU_AGENT_EDITS=propose): the chip says so; one click is Auto.
  const chip = page.getByRole("button", { name: "Design changes" });
  await expect(chip).toHaveText(/Propose/, { timeout: 30_000 });
  await setMode(page, "Auto");

  const agent = await session(AGENT);
  // rectangleSketch({ width: 40, height: 10, holes: [{ center: [30, 5], diameter: 4 }] }) from @niulang/core, written out.
  const sketch = { kind: "sketch", schemaVersion: 3, title: "Rectangle 40 × 10", plane: { origin: [0, 0, 0], normal: [0, 0, 1], xDir: [1, 0, 0] }, elements: [
    { id: "bottom", type: "line", from: [0, 0], to: [40, 0] }, { id: "right", type: "line", from: [40, 0], to: [40, 10] },
    { id: "top", type: "line", from: [40, 10], to: [0, 10] }, { id: "left", type: "line", from: [0, 10], to: [0, 0] },
    { id: "hole1", type: "circle", center: [30, 5], radius: 2 },
  ], constraints: [], external: [] };
  for (const [id, title] of [["auto-plate-a", "Auto plate A"], ["auto-plate-b", "Auto plate B"]]) {
    await agent.call("niulang.pad", { item: id, itemTitle: title, project: "auto-test", sketch, length: 2, reason: "a flat bar with a hole" });
  }
  await agent.call("niulang.assembly.create", { title: "Auto hinge", parts: [{ item: "auto-plate-a" }, { item: "auto-plate-b" }] });
  await agent.call("niulang.mate.add", { assembly: "auto-hinge", mate: { mate: "concentric", title: "Pin", a: end("auto-plate-b", "Pad 1 side hole1"), b: end("auto-plate-a", "Pad 1 side hole1"), reason: "the dowel" } });
  await agent.call("niulang.mate.add", { assembly: "auto-hinge", mate: { mate: "coincident", title: "B on A", a: end("auto-plate-b", "Pad 1 start face"), b: end("auto-plate-a", "Pad 1 end face"), reason: "stacked" } });
  const m = (await agent.call("niulang.mates.get", { assembly: "auto-hinge" })) as { mates: { state: string }[]; solve: { status: string } };
  expect(m.mates.map((x) => x.state)).toEqual(["kept", "kept"]);

  await page.goto("/?item=auto-hinge");
  await loaded(page);
  const tree = page.getByTestId("assembly-tree");
  await expect(tree.locator("[data-mate]")).toHaveCount(2);
  await expect(tree.locator(".prop")).toHaveCount(0);
  await expect(tree.getByRole("button", { name: /^Keep / })).toHaveCount(0);
  await expect(page.getByTestId("keep-all")).toHaveCount(0);

  // Manual: two more mates wait as dashed rows in Items, with Keep all (2) at the top.
  await setMode(page, "Propose");
  await agent.call("niulang.mate.add", { assembly: "auto-hinge", mate: { mate: "angle", title: "Opening", a: end("auto-plate-b", "Pad 1 side right"), b: end("auto-plate-a", "Pad 1 side right"), angle: 30, reason: "open it 30°" } });
  await agent.call("niulang.mate.add", { assembly: "auto-hinge", mate: { mate: "angle", title: "Opening 2", a: end("auto-plate-b", "Pad 1 side right"), b: end("auto-plate-a", "Pad 1 side right"), angle: 40, reason: "or 40°" } });
  await page.reload();
  await loaded(page);
  await expect(tree.locator("[data-mate].prop")).toHaveCount(2);
  await expect(tree.locator('[data-mate].prop').first()).toHaveAttribute("title", /Proposed by claude-opus-5-5: open it 30°/);
  await expect(page.getByTestId("keep-all")).toContainText("Keep all (2)");
  await tree.getByRole("button", { name: "Drop Opening 2" }).click();
  await expect(tree.locator("[data-mate].prop")).toHaveCount(1);
  await tree.getByRole("button", { name: "Keep Opening" }).click();
  await expect(tree.locator("[data-mate].prop")).toHaveCount(0);
  // The item card's Mates section shows state only: no Keep / Drop there.
  await page.getByTestId("item-header").click();
  await expect(page.getByTestId("mates").getByRole("button", { name: /^(Keep|Drop) / })).toHaveCount(0);

  // Hardware still asks, whatever the mode: the agent's supply set waits for Ben.
  await setMode(page, "Auto");
  const ben = await session({ kind: "human", id: "Ben" });
  const psu = (await ben.call("lab.simulate", { model: "SUPPLY", id: "auto-psu" })) as { id: string };
  const seen = new Promise<unknown[]>((res) => { const off = ben.on("labPending", (l) => { if ((l as unknown[]).length) { off(); res(l as unknown[]); } }); });
  // The refusal is expected: handle it from the start, or it may come before `rejects` is attached and Playwright ends
  // the test on an unhandled rejection (batch 30 second Niulang run), leaving the server in Auto.
  const set = expect(agent.call("lab.supply.set", { id: psu.id, channel: 1, volts: 3.3, currentLimit: 0.1 })).rejects.toThrow(/nobody approved/);
  const [p] = (await seen) as { id: string; action: string }[];
  expect(p!.action).toBe("supply");
  await ben.call("lab.decide", { id: p!.id, approve: false });
  await set;
  // Back to Manual: the mode is the person's preference, kept for the specs that run after this one on the same server.
  await setMode(page, "Propose");
  // The chip changes at once; the preference is saved after. Wait for it, or the next spec on this server may still
  // see Auto (seen in batch 27 night B, when opening a part got slower).
  await expect.poll(async () => ((await ben.call("prefs.get", {})) as { agentEdits?: string }).agentEdits, { timeout: 30_000 }).toBe("propose");
  ben.close();
  agent.close();
});
