/**
 * Settings (D0295, was the Features page of D0127) in a real browser: add-ons that are off have no header
 * buttons; turning one on shows its button and panel, turning it off closes them; what another add-on needs
 * can't be turned off; an agent's request waits for Allow under Agents ask. Then every section of Settings,
 * the search, the key strip switch, and the old "features" id opening it at Add-ons. Leaves the add-ons as
 * this run started them (the next specs rely on it).
 */
import { expect, type Locator, type Page, test } from "@playwright/test";
import { type Actor, ADDON_IDS, connectSession } from "@zhinu/core";
import { addonsOn, coreOnly } from "./features.ts";
import { leavesRow } from "./account-menu.ts";

const RPC = `ws://localhost:${process.env["ZHINU_E2E_PORT"] ?? 5190}/rpc`;
const ben: Actor = { kind: "human", id: "Ben" };
const agent: Actor = { kind: "agent", id: "e2e-agent", model: "test-model", provider: "playwright (not an AI)", onBehalfOf: "Ben" };

/** Settings, open, at a section (its list on the left). */
async function settings(page: Page, section?: string): Promise<Locator> {
  const panel = page.getByLabel("Zhinü settings", { exact: true });
  if (!(await panel.isVisible())) await page.getByRole("button", { name: "Settings", exact: true }).click();
  if (section) await panel.getByRole("tab", { name: new RegExp(`^${section}`) }).click();
  return panel;
}

async function open(page: Page) {
  await page.goto("/?design=fixture/rc_filter");
  await expect(page.locator(".conn-live")).toBeVisible();
  await expect(page.locator('.app:is([data-design="fixture/rc_filter"], [data-design="rc_filter"])')).toBeVisible({ timeout: 15_000 });
}

test("header buttons follow the add-ons; Settings turns one on and off; agents ask first", async ({ page }) => {
  const c = await connectSession(RPC, ben, WebSocket as never);
  const start = (await c.call("features.list", {})).on;
  try {
    await open(page);
    // The core is always there; add-ons only when on.
    for (const name of ["Simulate", "Chat", "Settings", "Library"]) await expect(page.getByRole("button", { name, exact: true })).toBeVisible();
    // One design's windows open from Items, not the bar, with their add-ons on or off (batch 23 item 4, D0440).
    for (const name of ["BOM table", "Layout viewer", "Faults", "Interconnect table"]) await expect(page.getByRole("button", { name, exact: true }), name).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Lab", exact: true })).toHaveCount(addonsOn("lab") ? 1 : 0);
    // What leaves this computer is a row of the account's menu (Qixi Q0291).
    await expect(await leavesRow(page)).toHaveCount(addonsOn("session-map") ? 1 : 0);
    await page.keyboard.press("Escape");
    // Units and bring-up have no windows, on or off: they are chat commands and a card (D0148).
    for (const name of ["Units", "Bring-up"]) await expect(page.getByRole("button", { name, exact: true }), name).toHaveCount(0);

    const panel = await settings(page, "Add-ons");
    await expect(panel.getByText("Core (always on)")).toBeVisible();
    // Who it applies to, in words (D0296).
    await expect(panel.locator('[data-setting="addons-all"] .settings-scope')).toHaveText("Everyone in this knowledge base");
    // What bring-up needs can't be turned off while bring-up is on.
    if (addonsOn("bringup")) await expect(panel.getByRole("button", { name: "Fault library (FMEA): on" })).toBeDisabled();

    // The layout add-on has no window of its own any more: it is the board view's editor (D0260).
    const toggle = panel.getByRole("button", { name: /^Layout editor: (on|off)$/ });
    const parasitics = panel.getByRole("button", { name: /^Board parasitics: (on|off)$/ });
    if (addonsOn("parasitics")) {
      // Board parasitics (D0535) needs it: disabled, and the page says why, until that is off.
      await expect(toggle).toBeDisabled();
      await expect(panel.locator('[data-feature="layout"]')).toContainText("Stays on while Board parasitics is on.");
      await parasitics.click();
      await expect(parasitics).toHaveAttribute("aria-pressed", "false");
      await expect(panel.locator('[data-feature="layout"]')).not.toContainText("Stays on while");
    }
    if (addonsOn("layout")) {
      await toggle.click();
      await expect(page.locator(".toast")).toContainText("Layout editor off");
    }
    await expect(page.getByRole("button", { name: "PCB layout", exact: true })).toHaveCount(0);
    await expect(toggle).toHaveAttribute("aria-pressed", "false");
    await expect(c.call("layout.review", {})).rejects.toThrow(/add-on, which is off/);

    await toggle.click();
    await expect(toggle).toHaveAttribute("aria-pressed", "true");
    await expect(c.call("layout.get", {})).resolves.toBeTruthy();

    // An agent asks to turn the session map on (or off): it waits for Allow under Settings → Agents ask.
    const wasOn = addonsOn("session-map");
    const bot = await connectSession(RPC, agent, WebSocket as never);
    const asked = bot.call("features.set", { id: "session-map", on: !wasOn, why: "to show who is connected" });
    await expect(page.getByRole("button", { name: "Settings", exact: true }).locator("sup")).toHaveText("1");
    await panel.getByRole("tab", { name: /^Agents ask/ }).click();
    const ask = panel.getByRole("tabpanel", { name: "Agents ask" });
    await expect(ask).toContainText(`to turn Session map ${wasOn ? "off" : "on"}`);
    await expect(ask).toContainText("to show who is connected");
    await ask.getByRole("button", { name: "Allow" }).click();
    await asked;
    await expect(await leavesRow(page)).toHaveCount(wasOn ? 0 : 1);
    await page.keyboard.press("Escape");
    bot.close();
  } finally {
    // Back to how this run started (dependents first when turning off).
    for (const id of [...ADDON_IDS].reverse()) if (!start.includes(id)) await c.call("features.set", { id, on: false }).catch(() => undefined);
    for (const id of ADDON_IDS) if (start.includes(id)) await c.call("features.set", { id, on: true });
    expect((await c.call("features.list", {})).on.sort()).toEqual([...start].sort());
    c.close();
  }
});

test("core only: an add-on's files show as kept while it is off", async ({ page }) => {
  test.skip(!coreOnly, "the core-only pass (ZHINU_E2E_FEATURES=core)");
  const c = await connectSession(RPC, ben, WebSocket as never);
  await c.call("cell.open", { id: "fixture/rc_filter" });
  await c.call("features.set", { id: "units", on: true });
  await c.call("units.create", { type: "board", serial: "E2E-OFF-1" });
  await c.call("features.set", { id: "units", on: false });
  // A unit lives in its cell's production/units/ since kbSchemaVersion 6 (batch 27 e10), so look in the open project's
  // root (D0156): another spec may have left a knowledge-base-wide production/units/ (the old place) in the tree.
  await c.call("explorer.roots.set", { roots: { schemaVersion: 4, roots: [{ kind: "product" }] } as never });
  try {
    await open(page);
    const files = page.getByRole("button", { name: "Show files" });
    if ((await files.getAttribute("aria-pressed")) !== "true") await files.click();
    await page.locator('[data-files-tab="files"]').click();
    const product = page.locator('.tree-group[data-root="product"]');
    // A cell's files show once its arrow is opened (Qixi Q0578); a root that is the cell itself has no row for it.
    await expect(product.locator(".tree-arrow, .tree-dir").first()).toBeVisible();
    const arrow = product.locator(".tree-arrow").first();
    if ((await arrow.count()) && (await arrow.getAttribute("aria-expanded")) !== "true") await arrow.click();
    for (const name of ["production", "units", "E2E-OFF-1"]) {
      const folder = product.locator(".tree-dir", { hasText: new RegExp(`^. ${name}$`) }).first();
      await expect(folder).toBeVisible();
      if ((await folder.getAttribute("aria-expanded")) !== "true") await folder.click();
    }
    await expect(product.getByLabel("Units and travelers add-on, off").first()).toBeVisible();
  } finally {
    await c.call("explorer.roots.set", { roots: null });
    c.close();
  }
});

test("All off and All on (D0138): every add-on at once, the core stays; leaves the add-ons as it found them", async ({ page }) => {
  const c = await connectSession(RPC, ben, WebSocket as never);
  const start = await c.call("features.list", {});
  try {
    await open(page);
    const panel = await settings(page, "Add-ons");
    const allOn = panel.getByRole("button", { name: "All on", exact: true });
    const allOff = panel.getByRole("button", { name: "All off", exact: true });
    const chips = panel.locator(".feature .chip");
    const headerAddon = page.getByRole("button", { name: "Lab", exact: true }); // an add-on with a top-bar button (Faults moved to Items, D0440)

    // All off: no add-on is on, their header buttons go, the core's stay. (In the core-only pass it starts off already.)
    if (start.on.length > 0) {
      await allOff.click();
      await expect(page.locator(".toast")).toBeVisible();
    }
    await expect(allOff).toBeDisabled();
    await expect(chips.first()).toBeVisible();
    for (const chip of await chips.all()) await expect(chip).toHaveAttribute("aria-pressed", "false");
    await expect(headerAddon).toHaveCount(0);
    for (const name of ["Simulate", "Chat", "Settings"]) await expect(page.getByRole("button", { name, exact: true })).toBeVisible();
    expect((await c.call("features.list", {})).on).toEqual([]);

    // All on: every add-on, and later ones too ("all" in the features file).
    await allOn.click();
    for (const chip of await chips.all()) await expect(chip).toHaveAttribute("aria-pressed", "true");
    await expect(allOn).toBeDisabled();
    await expect(allOff).toBeEnabled();
    await expect(panel.getByText("All on, including add-ons added later.", { exact: false })).toBeVisible();
    await expect(headerAddon).toHaveCount(1);
    const on = await c.call("features.list", {});
    expect(on.all).toBe(true);
    expect([...on.on].sort()).toEqual([...ADDON_IDS].sort());

    // Turning one off afterwards leaves "all" (the rest stay on). Layout editor only once Board parasitics, which needs it, is off.
    await panel.getByRole("button", { name: /^Board parasitics: on$/ }).click();
    await expect(panel.getByRole("button", { name: /^Board parasitics: off$/ })).toBeVisible();
    await panel.getByRole("button", { name: /^Layout editor: on$/ }).click();
    await expect(panel.getByRole("button", { name: /^Layout editor: off$/ })).toBeVisible();
    await expect(allOn).toBeEnabled();
    expect((await c.call("features.list", {})).all).toBeFalsy();
  } finally {
    if (start.all) await c.call("features.set", { id: "all", on: true });
    else {
      await c.call("features.set", { id: "all", on: false });
      for (const id of ADDON_IDS) if (start.on.includes(id)) await c.call("features.set", { id, on: true });
    }
    expect((await c.call("features.list", {})).on.sort()).toEqual([...start.on].sort());
    c.close();
  }
});

test("every section of Settings works; search; the key strip switch; who each setting is for; the old Features id", async ({ page }) => {
  const c = await connectSession(RPC, ben, WebSocket as never);
  try {
    await open(page);
    const panel = await settings(page);
    const tabs = panel.getByRole("tab");
    await expect(tabs).toHaveText([/^Add-ons/, /^Agents ask/, "Chat and models", "Parts policy", "Python", "Agents", "Hotkeys", "Display", "Plot", "Companion", "Knowledge base", "Your account", "People and devices", "Session map", "Usage", "About"]);

    // Search: by the words of a setting, not only the section's name.
    const search = panel.getByRole("searchbox", { name: "Search settings" });
    await search.fill("strip");
    await expect(tabs).toHaveText(["Hotkeys"]);
    await expect(panel.getByRole("tabpanel", { name: "Hotkeys" })).toBeVisible();
    await search.fill("ollama");
    await expect(tabs).toHaveText(["Chat and models"]);
    await search.fill("nothing like this");
    await expect(tabs).toHaveCount(0);
    await expect(panel.getByText("Nothing matches")).toBeVisible();
    await search.fill("");

    // Hotkeys: the key strip (this browser) and the keys (the person's prefs), click to rebind.
    await panel.getByRole("tab", { name: "Hotkeys" }).click();
    const strip = panel.getByRole("switch", { name: "Show the key strip" });
    await expect(panel.locator('[data-setting="key-strip"] .settings-scope')).toHaveText("You, in this browser");
    await expect(panel.locator('[data-setting="keys"] .settings-scope')).toHaveText("You, on this computer");
    const shown = await strip.isChecked();
    await strip.click();
    expect(await page.evaluate(() => localStorage.getItem("qixi.keyStrip.hidden"))).toBe(shown ? "1" : "0");
    await strip.click();
    await expect(strip).toBeChecked({ checked: shown });
    const wire = panel.locator('tr[data-action="wire"] .key-btn');
    await wire.click();
    await page.keyboard.press("Control+Shift+Y");
    await expect(wire).toContainText(/Shift\+Y/i);
    expect((await c.call("prefs.get", {})).keymap?.wire).toEqual(["ctrl+shift+y"]);
    await panel.getByRole("button", { name: "Reset to KiCad's" }).click();
    await expect(wire).not.toContainText(/Shift\+Y/i);

    // Chat and models: the shared form, on this computer for everyone.
    await panel.getByRole("tab", { name: "Chat and models" }).click();
    await expect(panel.locator('[data-setting="chat-model"] .settings-scope')).toHaveText("Everyone using this computer");
    await expect(panel.getByRole("group", { name: "Images" })).toBeVisible();
    await expect(panel.getByLabel("Provider").first()).toBeVisible();

    // Parts policy: the workspace's.
    await panel.getByRole("tab", { name: "Parts policy" }).click();
    await expect(panel.getByLabel("Parts policy").first()).toBeVisible();

    // Display: theme (this browser) and the person's choices; a change is a prefs command.
    await panel.getByRole("tab", { name: "Display" }).click();
    await panel.getByLabel("Selection shape").selectOption("box");
    await expect.poll(async () => (await c.call("prefs.get", {})).selectShape).toBe("box");
    await panel.getByLabel("Selection shape").selectOption("lasso");
    await expect(panel.getByLabel("Theme", { exact: true }).last()).toBeVisible();
    // The clock, on this device.
    const clock = panel.getByLabel("Clock", { exact: true });
    await expect(clock).toHaveValue("auto");
    await clock.selectOption("24");
    expect(await page.evaluate(() => localStorage.getItem("qixi.clock"))).toBe("24");
    if (process.env["ZHINU_SHOTS"]) await page.screenshot({ path: `${process.env["ZHINU_SHOTS"]}/settings-clock.png` });
    await clock.selectOption("auto");

    // Plot (D0501): the mouse rows, scoped to the person. Python (D0503): which Python runs computed traces. Agents: its own spec (b30-a).
    await panel.getByRole("tab", { name: "Plot", exact: true }).click();
    await expect(panel.getByLabel("Wheel does", { exact: true })).toBeVisible();
    await panel.getByRole("tab", { name: "Python", exact: true }).click();
    await expect(panel.getByLabel("Python program", { exact: true })).toBeVisible();
    await panel.getByRole("tab", { name: "Agents", exact: true }).click();
    await expect(panel.getByRole("tabpanel", { name: "Agents" })).toBeVisible();

    // Companion, Workspace, Usage.
    await panel.getByRole("tab", { name: "Companion" }).click();
    await panel.getByLabel("Break length in minutes").fill("7");
    await expect.poll(async () => (await c.call("prefs.get", {})).companion?.breakLength).toBe(7);
    await panel.getByRole("tab", { name: "Knowledge base" }).click();
    await expect(panel.locator('[data-setting="kb-path"] code')).not.toBeEmpty();
    await expect(panel.locator('[data-setting="who"]')).toContainText("Ben");
    await panel.getByRole("tab", { name: "Usage" }).click();
    await expect(panel.getByText("Chat commands you used")).toBeVisible();

    // An agent opens it by the old id: Settings, at Add-ons (D0295).
    const bot = await connectSession(RPC, agent, WebSocket as never);
    await bot.call("view.openTab", { tab: "features" as never });
    await expect(panel.getByRole("tabpanel", { name: "Add-ons" })).toBeVisible();
    await bot.call("view.openTab", { tab: "settings", section: "hotkeys" });
    await expect(panel.getByRole("tabpanel", { name: "Hotkeys" })).toBeVisible();
    bot.close();
  } finally {
    await c.call("prefs.set", { prefs: { companion: { breakLength: 5 } } }).catch(() => undefined);
    c.close();
  }
});
