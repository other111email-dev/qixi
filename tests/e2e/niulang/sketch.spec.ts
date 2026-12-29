/**
 * The sketcher (batch 12 item 10 "Done"; Niulang D0036–D0038): draw a bracket profile with the keys and the
 * mouse on the XY plane, constrain it fully (inferred while drawing, then K dimensions and / Distance X|Y),
 * change one dimension and it re-solves, pad it; an over-constrained dimension is named; an agent's value is
 * dashed until Ctrl+Enter keeps it.
 * Run: cd tests/e2e && NIULANG_E2E_PORT=5270 npx playwright test -c niulang/playwright.config.ts --workers=1 sketch.spec.ts
 * Its part is "e2e-sketch-bracket", not feature-tree.spec.ts's "e2e-bracket": one server runs the whole suite, so a
 * part of the same name would already have that spec's pads and the volume would be theirs too.
 */
import { expect, type Page, test } from "@playwright/test";
import { connectSession } from "@zhinu/core";

const PORT = Number(process.env.NIULANG_E2E_PORT ?? 5203);

/** The page position of a sketch point (mm), from the canvas' view (data-scale, data-cx, data-cy). */
async function at(page: Page, [x, y]: [number, number]): Promise<[number, number]> {
  const svg = page.getByTestId("sketcher").locator("svg");
  const box = (await svg.boundingBox())!;
  const v = await svg.evaluate((el) => ({ s: Number(el.dataset.scale), cx: Number(el.dataset.cx), cy: Number(el.dataset.cy) }));
  return [box.x + box.width / 2 + (x - v.cx) * v.s, box.y + box.height / 2 - (y - v.cy) * v.s];
}
const click = async (page: Page, p: [number, number], shift = false) => {
  const [x, y] = await at(page, p);
  if (shift) await page.keyboard.down("Shift"); // mouse.click has no modifiers
  await page.mouse.click(x, y);
  if (shift) await page.keyboard.up("Shift");
};
const status = (page: Page) => page.getByTestId("sketch-status");
const idle = (page: Page) => expect(page.getByText(/Solving…|Padding…|Moving…/)).toHaveCount(0, { timeout: 30_000 });

test("Niulang sketcher: draw a bracket, constrain it fully, change a dimension, pad it", async ({ page }) => {
  test.setTimeout(180_000); // about 40 solves and a pad, one after another (16 s when the machine is quiet)
  // No night for the companion (as sheet-metal.spec.ts): after 23:00 her bedtime bubble sat over the second corner.
  const ben = await connectSession<never>(`ws://localhost:${PORT}/rpc`, { kind: "human", id: "Ben" }, WebSocket as never) as unknown as { call(m: string, p: unknown): Promise<unknown>; close(): void };
  await ben.call("prefs.set", { prefs: { companion: { nightFrom: 0, nightTo: 0 } } });
  ben.close();
  await page.addInitScript(() => localStorage.setItem("niulang.theme", "light"));
  await page.goto("/");
  await expect(page.locator(".brand")).toHaveText("牛郎 Niulang");

  // New sketch for a new part, on the XY plane: a tab beside the 3D view.
  await page.getByRole("button", { name: "New sketch…" }).click();
  await page.getByLabel("Part for the sketch").fill("e2e-sketch-bracket");
  await page.getByRole("button", { name: "XY plane" }).click();
  const sk = page.getByTestId("sketcher");
  await expect(sk).toBeVisible();
  // Room to draw: the sketch tab maximised.
  await page.locator(".dv-groupview", { has: sk }).getByRole("button", { name: "Maximise" }).click();
  await expect(status(page)).toContainText("nothing drawn yet");
  await expect(sk.getByLabel("Sketch keys")).toContainText("Line L");

  // L: the L profile, corner by corner, starting on the origin and closing back on the first point.
  // Clicks are placed from the canvas' view, so first let the maximised tab's refit settle (a click on the old view
  // missed the origin when the machine was busy).
  const scale = () => sk.locator("svg").evaluate((el) => el.dataset.scale);
  await expect.poll(async () => { const a = await scale(); await page.waitForTimeout(300); return a === (await scale()); }, { timeout: 10_000 }).toBe(true);
  // Each line is in the sketch before the next click: "Solving…" may not show yet when idle() looks, and a click
  // while the line before it is still on its way starts from the wrong point (seen when the machine was busy).
  const watcher = await connectSession<never>(`ws://localhost:${PORT}/rpc`, { kind: "human", id: "Ben" }, WebSocket as never) as unknown as { call(m: string, p: unknown): Promise<unknown>; close(): void };
  const drawn = async () => {
    const list = (await watcher.call("niulang.sketch.list", { item: "e2e-sketch-bracket" }).catch(() => [])) as { id: string }[];
    if (!list[0]) return 0;
    return ((await watcher.call("niulang.sketch.get", { sketch: list[0].id })) as { sketch: { elements: unknown[] } }).sketch.elements.length;
  };
  await sk.locator(".nl-sketch-canvas").focus();
  await page.keyboard.press("l");
  const corners = [[0, 0], [60, 0], [60, 8], [10, 8], [10, 40], [0, 40], [0, 0]] as [number, number][];
  for (const [i, p] of corners.entries()) {
    await click(page, p);
    if (i) await expect.poll(drawn, { timeout: 30_000 }).toBe(i);
    await idle(page);
  }
  watcher.close();
  // Joined ends, level and upright lines were inferred; what's left is said in words.
  await expect(status(page)).toContainText("Under-constrained: 4 degrees of freedom left");
  await expect(sk.getByText(/inferred while drawing/)).toBeVisible();

  // K: four lengths.
  await page.keyboard.press("Escape");
  await page.keyboard.press("k");
  const dim = async (p: [number, number], v: string) => {
    await click(page, p);
    const input = sk.locator(".nl-sketch-ask input");
    await input.fill(v);
    await input.press("Enter");
    await idle(page);
  };
  await dim([30, 0], "60");
  await dim([60, 4], "8");
  await dim([5, 40], "10");
  await dim([0, 20], "40");
  await expect(status(page)).toContainText("Fully constrained (0 degrees of freedom)");
  await expect(page.getByTestId("sketch-badge")).toHaveText("Fully constrained");

  // C: a hole in the foot; K its diameter; / Distance X and Distance Y from the origin.
  await page.keyboard.press("c");
  await click(page, [50, 4]);
  await click(page, [53, 4]);
  await idle(page);
  await expect(status(page)).toContainText("3 degrees of freedom left");
  await page.keyboard.press("k");
  await dim([50, 7], "6.6");
  await page.keyboard.press("Escape");
  for (const [word, v] of [["distance x", "50"], ["distance y", "4"]] as const) {
    await click(page, [0, 0]);
    await click(page, [50, 4], true);
    // The sketcher's / finder folded into ? (D0373, Niulang D0120): its constraints first, Enter applies the first.
    await page.keyboard.press("Shift+?");
    const index = page.getByRole("dialog", { name: "Hotkeys" });
    await index.getByLabel("Type what you want").fill(word);
    // Enter runs the first row as it is then: the constraint's row comes once the sketcher has the two points
    // selected (in a long run the Enter came first and ran nothing), so as a person would, see it first.
    await expect(index.getByRole("option").first()).toContainText(new RegExp(`Constrain: ${word}`, "i"));
    await page.keyboard.press("Enter");
    const input = sk.locator(".nl-sketch-ask input");
    await input.fill(v);
    await input.press("Enter");
    await idle(page);
  }
  await expect(status(page)).toContainText("Fully constrained (0 degrees of freedom)");
  if (process.env.NIULANG_SHOTS) await page.screenshot({ path: `${process.env.NIULANG_SHOTS}/sketch-bracket.png` });

  // Change one dimension (click its number on the drawing): it re-solves, still fully constrained.
  await sk.locator(".nl-sk-dim", { hasText: /^60$/ }).dispatchEvent("mousedown");
  await sk.locator(".nl-sketch-ask input").fill("75");
  await sk.locator(".nl-sketch-ask input").press("Enter");
  await idle(page);
  await expect(status(page)).toContainText("Fully constrained");
  await expect(sk.locator(".nl-sk-dim", { hasText: /^75$/ })).toBeVisible();

  // Pad it: (75·8 + 10·32 − π·3.3²)·8 = 7086.30 mm³.
  await sk.getByLabel("Pad length (mm)").fill("8");
  await sk.getByRole("button", { name: "Pad", exact: true }).click();
  await expect(page.getByTestId("sketch-pad")).toContainText("volume 7086.30", { timeout: 90_000 });

  // Over-constrained: a second length on the foot is named with the one it fights, and can be removed.
  await sk.locator(".nl-sketch-canvas").focus();
  await page.keyboard.press("k");
  await dim([30, 0], "58");
  await expect(status(page)).toContainText("Over-constrained");
  await expect(sk.getByRole("alert").first()).toContainText(/distance 58 mm \(l1\) conflicts with distance 75 mm/);
  await sk.getByRole("button", { name: /^Remove k/ }).click();
  await idle(page);
  await expect(status(page)).toContainText("Fully constrained");

  // An agent proposes a height: dashed until Ben keeps it with Ctrl+Enter.
  const agent = await connectSession<never>(`ws://localhost:${PORT}/rpc`, { kind: "agent", id: "e2e-agent", model: "qwen3-coder-30b", provider: "ollama (local)", onBehalfOf: "Ben" }, WebSocket as never);
  const list = await (agent as unknown as { call(m: string, p: unknown): Promise<{ id: string }[]> }).call("niulang.sketch.list", { item: "e2e-sketch-bracket" });
  const back = await (agent as unknown as { call(m: string, p: unknown): Promise<{ sketch: { constraints: { id: string; type: string; refs: string[] }[] } }> }).call("niulang.sketch.get", { sketch: list[0]!.id });
  const height = back.sketch.constraints.find((c) => c.type === "distance" && c.refs.length === 1 && c.refs[0] === "l6")!;
  await (agent as unknown as { call(m: string, p: unknown): Promise<unknown> }).call("niulang.sketch.edit", { sketch: list[0]!.id, repad: false, ops: [{ op: "set", constraint: height.id, value: 45 }] });
  agent.close();
  await sk.locator(".nl-sketch-canvas").focus();
  await page.keyboard.press("Escape"); // leave the K tool
  await page.keyboard.press("Enter"); // finish: the tab closes
  await expect(sk).toHaveCount(0);
  await page.getByRole("button", { name: "Maximise", pressed: true }).click(); // back to the tiled layout, Items in view
  // The padded sketch is nested under its pad, folded by default (Niulang D0111): unfold it.
  if (!(await page.locator(".nl-sk-item").count())) await page.locator(".nl-feat .nl-fold").first().click();
  await page.locator(".nl-sk-item").first().click();
  await expect(page.getByTestId("sketcher").locator(".nl-sketch-callout")).toContainText("The agent proposes distance 45 mm");
  await expect(page.locator(".nl-sk-dim.prop")).toHaveCount(1);
  await page.getByTestId("sketcher").locator(".nl-sketch-canvas").focus();
  await page.keyboard.press("Control+Enter");
  await idle(page);
  await expect(page.locator(".nl-sk-dim.prop")).toHaveCount(0);
  await expect(page.getByTestId("sketcher").locator(".nl-sketch-callout")).toHaveCount(0);
});

test("New sketch on a datum plane: XY turned 30° about x, 10 mm out (Niulang D0151)", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: "New sketch…" }).click();
  await page.getByLabel("Part for the sketch").fill("e2e-sketch-datum");
  await page.getByLabel("Datum angle (°)").fill("30");
  await page.getByLabel("Datum offset (mm)").fill("10");
  await page.getByRole("button", { name: "XY plane" }).click();
  await expect(page.getByTestId("sketcher")).toContainText("XY turned 30° about x, 10 mm out");
});

/**
 * The window reads its sketch again after every change in its folder, and the server's word of a change (`kbChanged`)
 * comes a moment after an edit's own answer. A reading asked for before an edit and answered after it took away what
 * was just drawn until the next one: a click on the new circle did nothing (batch 51, seen twice on GitHub at the 6.6 above).
 */
test("Niulang sketcher: a late reading doesn't take away what was just drawn", async ({ page }) => {
  const methods = new Map<number, string>(), late: (() => void)[] = [], words: (() => void)[] = [];
  let hold = false, edits = 0;
  await page.routeWebSocket(/\/rpc$/, (ws) => {
    const server = ws.connectToServer();
    const read = (m: string | Buffer) => { try { return JSON.parse(String(m)) as { id?: number; method?: string; event?: string }; } catch { return {}; } };
    ws.onMessage((m) => { const { id, method } = read(m); if (id !== undefined && method) methods.set(id, method); server.send(m); });
    server.onMessage((m) => {
      const { id, event } = read(m), method = id === undefined ? undefined : methods.get(id);
      // The first reading after `hold`, and every word of a change once it is held, wait to be let go.
      if (hold && method === "niulang.sketch.get" && !late.length) { late.push(() => ws.send(m)); return; }
      if (hold && event === "kbChanged" && late.length) { words.push(() => ws.send(m)); return; }
      ws.send(m);
      if (method === "niulang.sketch.edit") edits++;
    });
  });
  await page.goto("/");
  await page.getByRole("button", { name: "New sketch…" }).click();
  await page.getByLabel("Part for the sketch").fill("e2e-sketch-late");
  await page.getByRole("button", { name: "XY plane" }).click();
  const sk = page.getByTestId("sketcher"), details = sk.getByLabel("Sketch details");
  await expect(status(page)).toContainText("nothing drawn yet");
  const scale = () => sk.locator("svg").evaluate((el) => el.dataset.scale);
  await expect.poll(async () => { const a = await scale(); await page.waitForTimeout(300); return a === (await scale()); }, { timeout: 10_000 }).toBe(true);
  await sk.locator(".nl-sketch-canvas").focus();
  await page.keyboard.press("c");
  hold = true; // the reading the first circle's own change brings
  await click(page, [15, 20]);
  await click(page, [20, 20]);
  await expect(details).toContainText("1 circle");
  await expect.poll(() => late.length, { timeout: 30_000 }).toBe(1);
  await click(page, [40, 20]);
  await click(page, [45, 20]);
  await expect.poll(() => edits, { timeout: 30_000 }).toBe(2);
  await expect(details).toContainText("2 circles");
  late[0]!(); // from before the second circle
  // Long enough for the window to have drawn it: what is checked is that nothing goes away.
  await page.waitForTimeout(500);
  await expect(details).toContainText("2 circles");
  await page.keyboard.press("k");
  await click(page, [40, 25]);
  await expect(sk.locator(".nl-sketch-ask")).toContainText("Diameter of");
  // Let go, the window goes on hearing what others change.
  hold = false;
  for (const w of words) w();
  await expect(details).toContainText("2 circles");
});
