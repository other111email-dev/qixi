/**
 * One route per net in the board view (batch 14 item 2, D0318), on KiCad's ecc83 demo as Zhinü's own board:
 *
 * 1. Autoroute a net twice: the second proposal replaces the first (one route row, not two).
 * 2. An agent proposes a second route of a net the board already routes: Keep asks "Replace the existing
 *    route for …?" (a confirm dialog); OK takes the old tracks off and keeps the new one.
 * 3. An agent proposes a track of a routed net that would short it with another: Keep asks to replace
 *    (as in 2), and with OK is refused, the toast says where, the proposal stays pending.
 * The keeps, the replace and the refusal are in the design's history (query.history, area "layout").
 */
import { expect, test } from "@playwright/test";
import { type Actor, connectSession } from "@zhinu/core";
import { addonsOn, offReason } from "./features.ts";
import { ecc83 } from "./demos.ts";
import { openBoardViewer } from "./open-window.ts";
import { HAS_KICAD_DEMOS, NO_KICAD_DEMOS } from "./standalone.ts";

test.skip(!addonsOn("layout"), offReason("layout"));

const RPC = `ws://localhost:${process.env["ZHINU_E2E_PORT"] ?? 5190}/rpc`;
const ben: Actor = { kind: "human", id: "Ben" };
const agent: Actor = { kind: "agent", id: "e2e-chat", model: "claude-opus-5-5", provider: "anthropic (cloud)", onBehalfOf: "Ben" };
const DESIGN = ecc83("route-keep"); // its own copy (demos.ts)

type Conn = Awaited<ReturnType<typeof connectSession>>;
let me: Conn | undefined, ai: Conn | undefined;
test.afterEach(() => {
  me?.close();
  ai?.close();
  me = ai = undefined;
});

type Shape = { id?: string; layer: string; net?: string | null; purpose: string; geom: { type: string; points?: { x: number; y: number }[]; width?: number } };
const tracks = async (net?: string) => {
  const s = await me!.call("layout.get", {});
  const top = s.layout!.cells.find((c) => c.name === s.layout!.top)!;
  return (top.shapes as Shape[]).filter((x) => x.purpose === "track" && (!net || x.net === net));
};
const pending = async () => (await me!.call("layout.get", {})).proposals.filter((p) => p.opsStatus === "pending");

test("a second route of a net replaces, asks, or is refused when it shorts", async ({ page }) => {
  test.skip(!HAS_KICAD_DEMOS, NO_KICAD_DEMOS);
  test.setTimeout(240_000);
  me = await connectSession(RPC, ben, WebSocket as never, 20_000);
  ai = await connectSession(RPC, agent, WebSocket as never, 20_000);
  await me.call("cell.open", { id: DESIGN });
  await ai.call("cell.open", { id: DESIGN });
  await me.call("layout.start", { from: "board", replace: true });
  for (const p of await pending()) await me.call("layout.decide", { proposal: p.id, names: "all", decision: "rejected" });
  const all = await tracks();
  const lay = (await me.call("layout.get", {})).layout!;
  const zoned = new Set(((lay.cells.find((c) => c.name === lay.top) as { zones?: { net?: string | null }[] }).zones ?? []).map((z) => z.net));
  const nets = [...new Set(all.map((t) => t.net).filter((n): n is string => !!n && !zoned.has(n)))];
  expect(nets.length).toBeGreaterThanOrEqual(2);
  const [netA, netB] = nets as [string, string];

  // 1. Autoroute netA twice (from scratch): the second replaces the first.
  const r1 = await ai.call("layout.route.autoroute", { nets: [netA], unroute: true });
  const r2 = await ai.call("layout.route.autoroute", { nets: [netA], unroute: true });
  expect(r2.replaced).toEqual([r1.proposal]);
  expect((await pending()).map((p) => p.id)).toEqual([r2.proposal]);
  await me.call("layout.decide", { proposal: r2.proposal!, names: "all", decision: "rejected" });

  await page.goto(`/?design=${encodeURIComponent(DESIGN)}`);
  await expect(page.locator(".conn-live")).toBeVisible({ timeout: 60_000 });
  await openBoardViewer(page);
  const editor = page.locator(".layout-editor");
  await expect(editor).toBeVisible({ timeout: 60_000 });
  // The route's state is in the status line, its proposals on the proposals card (batch 28 e6, D0492).
  const route = page.locator('.board-status [data-status="route"]');

  // 2. The agent draws netA again on top of its route: Keep asks; OK replaces the old route.
  const old = await tracks(netA);
  expect(old.length).toBeGreaterThan(0);
  const copy = old[0]!;
  const p2 = await ai.call("layout.edit", { ops: [{ op: "add_shape", shape: { ...copy, id: undefined, geom: { ...copy.geom } } as never }], why: "e2e: a second route of the same net" });
  expect(p2.proposal).toBeDefined();
  const row = editor.locator(".proposal-bar");
  await expect(row).toBeVisible({ timeout: 30_000 });
  const asked = new Promise<string>((res) => page.once("dialog", (d) => (res(d.message()), void d.accept())));
  await row.getByRole("button", { name: "Keep the proposal" }).click();
  expect(await asked).toContain(`Replace the existing route for ${netA}?`);
  await expect.poll(async () => (await tracks(netA)).length, { timeout: 30_000 }).toBe(1);
  await page.locator(".board-panel").screenshot({ path: "test-results/route-keep-replaced.png" }).catch(() => undefined);

  // 3. A track of netB laid over a track of another net: refused, with the short said; still pending.
  const other = (await tracks()).find((t) => t.net && t.net !== netB)!;
  const p3 = await ai.call("layout.edit", { ops: [{ op: "add_shape", shape: { ...other, id: undefined, net: netB, geom: { ...other.geom } } as never }], why: "e2e: a shorting track" });
  await expect(row).toBeVisible({ timeout: 30_000 });
  // netB is routed already, so the keep asks first (D0318: a second route asks); OK, and the short refuses it.
  const asked3 = new Promise<string>((res) => page.once("dialog", (d) => (res(d.message()), void d.accept())));
  await row.getByRole("button", { name: "Keep the proposal" }).click();
  expect(await asked3).toContain(`Replace the existing route for ${netB}?`);
  await expect(page.locator(".toast")).toContainText("Not kept: it would short", { timeout: 30_000 });
  // Refused: nothing changed, netB's old route is still there.
  expect((await tracks(netB)).length).toBeGreaterThan(0);
  expect((await pending()).some((p) => p.id === p3.proposal)).toBe(true);
  await page.locator(".board-panel").screenshot({ path: "test-results/route-keep-short.png" }).catch(() => undefined);
  await me.call("layout.decide", { proposal: p3.proposal!, names: "all", decision: "rejected" });

  // The history has it all.
  const hist = (await me.call("query.history", {})).filter((b) => b.area === "layout").flatMap((b) => b.changes.map((c) => c.text));
  expect(hist.some((t) => t.startsWith("Replaced a route of"))).toBe(true);
  expect(hist.some((t) => /^Kept a route of .*took the old route/.test(t))).toBe(true);
  expect(hist.some((t) => t.startsWith("Refused to keep"))).toBe(true);
});
