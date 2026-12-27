/**
 * Agents sketch too (D0128) in a real browser: an agent's box round a part is drawn in the agent
 * colour, stroke by stroke (with Skip), can be hidden and cleared in one go without touching the
 * person's ink, and a sketch on a scratch page opens that page.
 */
import { byCell, cellIdRe } from "./cell-id.ts";
import { expect, type Page, test } from "@playwright/test";
import { type Actor, agentStrokes, connectSession, findSymbols, inkAnchor, type InkSpace, type Overlay, type Project, type SessionClient, symbolBox } from "@zhinu/core";

const RPC = `ws://localhost:${process.env["ZHINU_E2E_PORT"] ?? 5190}/rpc`;
const ben: Actor = { kind: "human", id: "Ben" };
const agent: Actor = { kind: "agent", id: "e2e-agent", model: "e2e-model", provider: "playwright (not an AI)", onBehalfOf: "Ben" };
const state = async (c: SessionClient) => (await c.call("state.get", {}))!.project;
const inkOf = (p: Project) => Object.values(p.overlays).filter((o): o is Overlay => o.kind === "ink");

async function open(page: Page, design: string) {
  await page.goto(`/?design=${encodeURIComponent(design)}`);
  await expect(page.locator(".conn-live")).toBeVisible();
  const watcher = await connectSession(RPC, ben, WebSocket as never);
  await expect.poll(async () => (await watcher.call("state.get", {}))?.designId, { timeout: 15_000 }).toMatch(cellIdRe(design));
  watcher.close();
  await expect(page.locator(`.app${byCell("data-design", design)}`)).toBeVisible({ timeout: 15_000 });
  await expect(page.locator("canvas.viewer").first()).toHaveAttribute("data-view", /scale/);
}

/** How many pixels of the agent-ink colour are on the schematic canvas now. */
const agentPixels = (page: Page) =>
  page.evaluate(() => {
    const c = document.querySelector<HTMLCanvasElement>("canvas.viewer")!;
    const hex = getComputedStyle(document.documentElement).getPropertyValue("--agent-ink").trim();
    const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
    const d = c.getContext("2d")!.getImageData(0, 0, c.width, c.height).data;
    let n = 0;
    for (let i = 0; i < d.length; i += 4) if (Math.abs(d[i]! - r!) < 16 && Math.abs(d[i + 1]! - g!) < 16 && Math.abs(d[i + 2]! - b!) < 16 && d[i + 3]! > 200) n++;
    return n;
  });

const inkAdd = (space: InkSpace, strokes: ReturnType<typeof agentStrokes>) => ({ type: "overlay.add", args: { kind: "ink", anchor: inkAnchor(space, { points: strokes.flatMap((s) => s.points) }), lifetime: "persisted", group: "agent-sketch:e2e", ink: { strokes, space } } });

test("an agent sketches round a part: its own colour, played back with Skip, hidden and cleared in one go", async ({ page }) => {
  await open(page, "fixture/rc_filter");
  const person = await connectSession(RPC, ben, WebSocket as never);
  const bot = await connectSession(RPC, agent, WebSocket as never);
  await person.call("dispatch", { commands: { type: "overlay.clear", args: { kind: "ink" } } as never });
  await person.call("prefs.set", { prefs: { agentInk: { hidden: false, rough: true, playback: "live" } } });
  const p = await state(person);
  const hit = findSymbols(p, "R1")[0]!;
  const doc = p.sheets[hit.file]!;
  const b = symbolBox(doc, doc.symbols.find((s) => s.uuid === hit.id)!);
  const space: InkSpace = { type: "sheet", path: hit.path };
  // A few shapes, so the playback takes long enough to see.
  const strokes = agentStrokes([
    { kind: "box", at: { x: b.min.x - 4, y: b.min.y - 4 }, w: b.max.x - b.min.x + 8, h: b.max.y - b.min.y + 8, label: "keep" },
    { kind: "arrow", from: { x: b.max.x + 30, y: b.min.y }, to: { x: b.max.x + 6, y: b.min.y } },
    { kind: "box", at: { x: b.max.x + 30, y: b.min.y - 10 }, w: 40, h: 20, label: "move here?" },
  ], { width: 0.5, textSize: 2.5, idPrefix: "e2e", anchor: () => ({ to: { type: "symbol", id: hit.id } }) });
  // The schematic's own colours may come close to the agent colour here and there: count against what's there before.
  const base = await agentPixels(page);
  await bot.call("dispatch", { commands: [inkAdd(space, strokes)] as never, why: "sketched an idea" });

  // It plays: the pill says so, and Skip draws the rest at once.
  const pill = page.getByRole("status").filter({ hasText: "An agent is sketching" });
  await expect(pill).toBeVisible();
  await pill.getByRole("button", { name: "Skip" }).click();
  await expect(pill).toBeHidden();
  await expect.poll(() => agentPixels(page)).toBeGreaterThan(base + 50);
  // Stored as the agent's, anchored to R1.
  const ink = inkOf(await state(person));
  expect(ink[0]!.ink!.strokes[0]).toMatchObject({ by: { kind: "agent", model: "e2e-model" }, anchor: { to: { type: "symbol", id: hit.id } }, color: "agent" });

  // The person draws next to it (their ink), then hides agent ink from the Draw toolbar.
  await person.call("dispatch", { commands: [{ type: "overlay.add", args: { kind: "ink", anchor: { type: "point", at: b.min, path: hit.path }, lifetime: "persisted", ink: { space, strokes: [{ id: "ben-1", points: [b.min, { x: b.min.x + 5, y: b.min.y + 5 }], width: 0.5, color: "red", tool: "pen" }] } } }] as never });
  await page.getByRole("button", { name: "Draw", exact: true }).first().click();
  const shown = page.getByRole("button", { name: "Agents' ink shown" });
  await expect(shown).toHaveAttribute("aria-pressed", "true");
  await shown.click();
  await expect(shown).toHaveAttribute("aria-pressed", "false");
  await page.getByRole("button", { name: "Done" }).click();
  await expect.poll(() => agentPixels(page)).toBeLessThanOrEqual(base);
  expect((await person.call("prefs.get", {})).agentInk).toMatchObject({ hidden: true });
  // Shown again, then all agent ink cleared in one go: the person's stays.
  await person.call("prefs.set", { prefs: { agentInk: { hidden: false } } });
  await page.getByRole("button", { name: "Draw", exact: true }).first().click();
  await expect(page.getByRole("button", { name: "Agents' ink shown" })).toHaveAttribute("aria-pressed", "true");
  await page.getByRole("button", { name: "Clear agents' ink" }).click();
  await expect.poll(async () => inkOf(await state(person)).map((o) => o.ink!.strokes[0]!.id)).toEqual(["ben-1"]);
  await page.getByRole("button", { name: "Done" }).click();
  person.close();
  bot.close();
});

test("an agent's sketch on a whiteboard opens it; the person can make and name whiteboards", async ({ page }) => {
  await open(page, "fixture/rc_filter");
  const person = await connectSession(RPC, ben, WebSocket as never);
  const bot = await connectSession(RPC, agent, WebSocket as never);
  await person.call("prefs.set", { prefs: { agentInk: { hidden: false, playback: "instant" } } });
  for (const k of Object.values((await state(person)).sketches)) await person.call("dispatch", { commands: [{ type: "sketch.remove", args: { sketch: k.id } }] as never });
  const r = await bot.call("dispatch", { commands: [{ type: "sketch.create", args: { name: "Power options" } }] as never });
  const pageId = r.created[0]!;
  const space: InkSpace = { type: "scratch", page: pageId, name: "Power options" };
  await bot.call("dispatch", { commands: [inkAdd(space, agentStrokes([{ kind: "box", at: { x: 0, y: 0 }, w: 30, h: 12, label: "LDO" }, { kind: "box", at: { x: 50, y: 0 }, w: 30, h: 12, label: "Buck" }], { width: 0.35, textSize: 2.5, idPrefix: "scr" }))] as never });
  // The page opens by itself, with its name.
  await expect(page.locator(".dv-tab").filter({ hasText: "Whiteboard: Power options" })).toBeVisible({ timeout: 10_000 });
  // One whiteboard: its name, clickable to rename (D0161); the chips to switch come with a second.
  await expect(page.getByRole("button", { name: "Power options: rename" })).toBeVisible();
  const painted = () => page.evaluate(() => {
    const c = document.querySelector<HTMLCanvasElement>("canvas.scratch-canvas")!;
    if (!c.width || !c.height) return 0; // there, but not laid out yet
    const d = c.getContext("2d")!.getImageData(0, 0, c.width, c.height).data;
    let n = 0;
    for (let i = 3; i < d.length; i += 4) if (d[i]! > 200) n++;
    return n;
  });
  await expect.poll(painted).toBeGreaterThan(100);
  // A new page from the bar, named in place.
  await page.getByRole("button", { name: "＋ Whiteboard" }).click();
  const name = page.getByLabel("Whiteboard name");
  await name.fill("Option B");
  await name.press("Enter");
  await expect.poll(async () => Object.values((await state(person)).sketches).map((k) => k.name).sort()).toEqual(["Option B", "Power options"]);
  await expect(page.getByRole("button", { name: "Power options", exact: true })).toHaveAttribute("aria-pressed", "false");
  await expect(page.getByRole("button", { name: "Option B", exact: true })).toHaveAttribute("aria-pressed", "true");
  person.close();
  bot.close();
});
