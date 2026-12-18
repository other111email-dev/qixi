/**
 * The design's part library stack, edited in the Library view's Library column (D0239, which moved it out of
 * the session map; D0206, D0214): shown in priority order with each library's policy; a new library folder, a
 * policy change, reordering and removing are each one command (one undo step) through the command API. The
 * session map no longer has the block. Not an add-on any more: runs in the core-only pass too.
 */
import { expect, type Page, test } from "@playwright/test";
import { type Actor, connectSession, type SessionClient } from "@zhinu/core";
import { addonsOn } from "./features.ts";

const RPC = `ws://localhost:${process.env["ZHINU_E2E_PORT"] ?? 5190}/rpc`;
const ben: Actor = { kind: "human", id: "Ben" };

const stackOf = async (c: SessionClient) => (await c.call("libraries.stack", {})).stack.map((e) => `${e.library}:${e.policy}`);
// KiCad 9's installed libraries join the stack last, as fallback, only where KiCad is installed (D0335, `withInstalled`).
const installed = async (c: SessionClient) => ((await c.call("libraries.list", {})).libraries.some((l) => l.name === "kicad9") ? ["kicad9:fallback"] : []);
// The e2e workspace is shared between specs: a name of our own, so library-view.spec's libraries don't get in the way.
const LIB = `stack-e2e-${Date.now().toString(36)}`;

async function openLibrary(page: Page) {
  await page.getByRole("button", { name: "Library", exact: true }).click();
  const lib = page.getByLabel("Library view");
  await expect(lib).toBeVisible();
  return lib;
}

test("library stack in the Library view: new library, policies, reorder, remove, add back, undo", async ({ page }) => {
  const c = await connectSession(RPC, ben, WebSocket as never);
  try {
    const made = await c.call("cell.create", { name: "stack-e2e" });
    await page.goto(`/?design=${encodeURIComponent(made.designId)}`);
    await expect(page.locator(".conn-live")).toBeVisible();
    const kicad = await installed(c);
    const lib = await openLibrary(page);
    const col = lib.getByLabel("Library", { exact: true });
    const row = (name: string) => col.locator(`button[data-library="${name}"]`);
    const tools = (name: string) => col.getByRole("group", { name: `${name} in the stack` });

    await expect(row("generic")).toContainText("prefer");
    // The generic library is chosen (it's the whole stack): its tools have no "never" and no ×.
    await expect(tools("generic").getByRole("button", { name: "prefer" })).toHaveAttribute("aria-pressed", "true");
    await expect(tools("generic").getByRole("button", { name: "never" })).toHaveCount(0);
    await expect(col.getByRole("button", { name: "Remove generic" })).toHaveCount(0);
    // The old link to the session map's stack editor is gone.
    await expect(lib.getByRole("button", { name: "Edit the stack…" })).toHaveCount(0);

    // ＋ New library: a folder, added above the generic library, and chosen.
    await col.getByRole("button", { name: "＋ New library" }).click();
    await col.getByLabel("Library name").fill(LIB);
    await col.getByRole("button", { name: "Make library" }).click();
    await expect.poll(() => stackOf(c)).toEqual([`${LIB}:prefer`, "generic:prefer", ...kicad]);
    await expect(col.locator("button[data-library]").first()).toHaveAttribute("data-library", LIB);
    await expect(row(LIB)).toHaveAttribute("aria-pressed", "true");

    // Its policy: fallback, then never (one command each).
    await tools(LIB).getByRole("button", { name: "fallback" }).click();
    await expect.poll(() => stackOf(c)).toEqual([`${LIB}:fallback`, "generic:prefer", ...kicad]);
    await expect(row(LIB)).toContainText("fallback");
    await tools(LIB).getByRole("button", { name: "never" }).click();
    await expect.poll(() => stackOf(c)).toEqual([`${LIB}:never`, "generic:prefer", ...kicad]);

    // Generic as the fallback (choose it first: the tools are under the chosen library).
    await row("generic").click();
    await tools("generic").getByRole("button", { name: "fallback" }).click();
    await expect.poll(() => stackOf(c)).toEqual([`${LIB}:never`, "generic:fallback", ...kicad]);

    // Reorder, then undo it: one step.
    await tools("generic").getByRole("button", { name: "Move generic up" }).click();
    await expect.poll(() => stackOf(c)).toEqual(["generic:fallback", `${LIB}:never`, ...kicad]);
    await expect(col.locator("button[data-library]").first()).toHaveAttribute("data-library", "generic");
    await c.call("undo", {});
    await expect(col.locator("button[data-library]").first()).toHaveAttribute("data-library", LIB);
    await expect.poll(() => stackOf(c)).toEqual([`${LIB}:never`, "generic:fallback", ...kicad]);

    // Out of the stack (the folder stays: it's listed as not in stack), then back in from its row.
    await row(LIB).click();
    await tools(LIB).getByRole("button", { name: `Remove ${LIB}` }).click();
    await expect.poll(() => stackOf(c)).toEqual(["generic:fallback", ...kicad]);
    await expect(row(LIB)).toContainText("not in stack");
    await col.getByRole("button", { name: `Add ${LIB} to the stack` }).click();
    await expect.poll(() => stackOf(c)).toEqual([`${LIB}:prefer`, "generic:fallback", ...kicad]);
    // Undo takes only that last add away.
    await c.call("undo", {});
    await expect.poll(() => stackOf(c)).toEqual(["generic:fallback", ...kicad]);

    // ＋ Add library still works from the list.
    await col.getByRole("button", { name: "＋ Add library" }).click();
    await col.getByLabel("Library to add").selectOption(LIB);
    await expect.poll(() => stackOf(c)).toEqual([`${LIB}:prefer`, "generic:fallback", ...kicad]);
    if (process.env.ZHINU_SHOT) await lib.screenshot({ path: process.env.ZHINU_SHOT });

    // The session map has no Part libraries block any more (D0239).
    if (addonsOn("session-map")) {
      const button = page.getByRole("button", { name: "What leaves this computer: open the session map in Settings" });
      await button.hover();
      await button.click();
      await expect(page.locator(".session-map")).toBeVisible();
      await expect(page.getByLabel("Part library stack")).toHaveCount(0);
    }
  } finally {
    c.close();
  }
});
