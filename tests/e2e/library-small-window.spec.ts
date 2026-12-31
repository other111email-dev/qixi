/**
 * Batch 11 item 5: in a small Library window (the default dock tile beside the schematic in an 800×600
 * window, and a phone-width window) ＋ Add a part… used to open its form below the columns, out of sight, so
 * the click looked like it did nothing. Now the form scrolls into view with its Name field focused, and a
 * picked cell's view scrolls in far enough to be seen (LibraryView.tsx, reveal.ts).
 */
import { expect, test } from "@playwright/test";
import { type Actor, connectSession } from "@zhinu/core";

const RPC = `ws://localhost:${process.env["ZHINU_E2E_PORT"] ?? 5190}/rpc`;
const ben: Actor = { kind: "human", id: "Ben" };
// Shared e2e workspace: a library of our own.
const LIB = "small-window-e2e";

for (const size of [{ width: 800, height: 600 }, { width: 390, height: 700 }]) {
  test(`library view at ${size.width}×${size.height}: ＋ Add a part… shows its form, Name focused; a picked cell's view shows`, async ({ page }) => {
    const c = await connectSession(RPC, ben, WebSocket as never);
    try {
      const made = await c.call("cell.create", { name: `small-lib-${size.width}` });
      await c.call("libraries.create", { name: LIB, title: "Small window test parts" }).catch(() => undefined);
      const gc = (await c.call("libraries.cell", { library: "generic", cell: "C" })).cell;
      await c.call("libraries.putCell", { library: LIB, cell: { ...gc, name: "SW-100N", description: "100 nF 0603 (test data)", symbol: { ...gc.symbol, libId: "SmallWin:SW-100N" } } });
      await c.call("dispatch", { commands: { type: "libraries.setStack", args: { stack: [{ library: LIB, policy: "prefer" }, { library: "generic", policy: "fallback" }] } } });

      await page.setViewportSize(size);
      await page.goto(`/?design=${encodeURIComponent(made.designId)}`);
      await expect(page.locator(".conn-live")).toBeAttached(); // on a phone a mark in the ☰, not seen (Q0280)
      // At a phone's width the windows are in the menu at the bottom, not in a bar (Qixi Q0126).
      if (size.width <= 700) await page.getByRole("button", { name: /^Windows:/ }).click();
      await page.getByRole("button", { name: "Library", exact: true }).click();
      const lib = page.getByLabel("Library view");
      await expect(lib).toBeVisible();
      const col = (name: string) => lib.getByLabel(name, { exact: true });
      await expect(col("Library").locator(`button[data-library="${LIB}"]`)).toHaveAttribute("aria-pressed", "true");

      // ＋ Add a part…: the form in sight (inside the view's scrolled box too), its Name field focused, no scrolling by hand.
      await col("Cell").getByRole("button", { name: "＋ Add a part…" }).click();
      const form = lib.getByRole("form", { name: "Add to library" });
      await expect(form).toBeInViewport();
      await expect(form.getByLabel("Cell name")).toBeFocused();
      await expect(form.getByLabel("Cell name")).toBeInViewport();
      if (process.env.ZHINU_SHOT) await page.screenshot({ path: process.env.ZHINU_SHOT.replace(/\.png$/, `-${size.width}-form.png`) });

      // Cancel, then pick a cell: its view (the inputs, first of inputs → output → card, D0376) comes into sight.
      await form.getByRole("button", { name: "Cancel" }).click();
      await lib.evaluate((el) => el.scrollTo({ top: 0 }));
      await col("Cell").locator('[data-cell="SW-100N"]').click();
      await expect(lib.getByLabel("Inputs", { exact: true })).toBeInViewport({ ratio: 0.1 });
    } finally {
      c.close();
    }
  });
}

// Library clicked before the design's state has arrived (a busy computer, the full e2e run): the view opened on the
// default stack's first library and stayed there. It now starts on the design's stack once the design lands.
test("library view opened before the design loads starts on the design's first library", async ({ page }) => {
  const c = await connectSession(RPC, ben, WebSocket as never);
  try {
    const made = await c.call("cell.create", { name: "small-lib-late" });
    await c.call("libraries.create", { name: LIB, title: "Small window test parts" }).catch(() => undefined);
    await c.call("dispatch", { commands: { type: "libraries.setStack", args: { stack: [{ library: LIB, policy: "prefer" }, { library: "generic", policy: "fallback" }] } } });
    // The design's state (state.get's answer) reaches the page 4 s late.
    await page.routeWebSocket(/\/rpc/, (ws) => {
      const server = ws.connectToServer();
      server.onMessage((m) => (typeof m === "string" && m.includes('"sheets"') && m.includes('"project"') ? void setTimeout(() => ws.send(m), 4000) : ws.send(m)));
      ws.onMessage((m) => server.send(m));
    });
    await page.goto(`/?design=${encodeURIComponent(made.designId)}`);
    await expect(page.locator(".conn-live")).toBeAttached(); // on a phone a mark in the ☰, not seen (Q0280)
    await expect(page.locator(`.app[data-design="${made.designId}"]`)).toHaveCount(0); // not loaded yet
    await page.getByRole("button", { name: "Library", exact: true }).click();
    const lib = page.getByLabel("Library view");
    await expect(lib.getByLabel("Library", { exact: true }).locator(`button[data-library="${LIB}"]`)).toHaveAttribute("aria-pressed", "true", { timeout: 15_000 });
  } finally {
    c.close();
  }
});
