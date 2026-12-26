/**
 * ⚙ Session map (D0078): the panel opens from the header, draws the live
 * session (people, server, chat model "none" when there is none, an MCP
 * agent on a local model), says what leaves this computer, glows wires when
 * edits pass, and exports SVG. Offline it still draws the page's own session.
 */
import { readFileSync } from "node:fs";
import { expect, type Page, test } from "@playwright/test";
import { type Actor, type ChatConfig, connectSession } from "@zhinu/core";
import { addonsOn, offReason } from "./features.ts";
import { removeNewChats } from "./chat-clean.ts";

// This spec sends to a model: its chats go after each test, so the next spec on the worker opens no leftover chat (s3).
removeNewChats();

// An add-on's spec (D0127): skipped in the core-only pass.
test.skip(!addonsOn("session-map"), offReason("session-map"));

const RPC = `ws://localhost:${process.env["ZHINU_E2E_PORT"] ?? 5190}/rpc`;
const ben: Actor = { kind: "human", id: "Ben" };
const tiasAgent: Actor = { kind: "agent", id: "qwen-e2e", model: "qwen3-coder", provider: "ollama (local)", onBehalfOf: "Tia" };

async function openMap(page: Page) {
  // The session map is a Settings section (D0438): the marker beside the connection opens it there.
  const marker = page.getByRole("button", { name: "What leaves this computer: open the session map in Settings" });
  await marker.hover();
  await marker.click();
  await expect(page.locator(".dv-tab", { hasText: "Settings" })).toBeVisible();
  await expect(page.locator(".session-map")).toBeVisible();
}

test("session map: nodes, paths, what leaves, activity, SVG export", async ({ page }) => {
  // Its own app name, so its own box: the map groups a person's connections by device and app and names the box after
  // the first, and a spec on the other worker may have a Ben script connected first (batch 41 fx4).
  const c = await connectSession(RPC, ben, WebSocket as never, 5000, { kind: "script", app: "e2e-session-map" });
  const agent = await connectSession(RPC, tiasAgent, WebSocket as never, 5000, { kind: "mcp", app: "e2e" });
  await c.call("cell.open", { id: "fixture/rc_filter" });
  await page.goto("/?design=fixture/rc_filter");
  await expect(page.locator(".conn-live")).toBeVisible();
  await expect(page.locator('.app:is([data-design="fixture/rc_filter"], [data-design="rc_filter"])')).toBeVisible({ timeout: 15_000 });
  await openMap(page);

  const map = page.locator(".session-map");
  await expect(map.locator('[data-node="server"]')).toContainText("Qixi server");
  await expect(map.locator('[data-node="server"]')).toContainText("this computer only");
  // A throwaway instance has no chat model and no voice: still a session.
  await expect(map.locator('[data-node="model:chat"]')).toContainText("none");
  await expect(map.locator('[data-node="proc:whisper"]')).toHaveAttribute("data-status", "off");
  await expect(map.locator(`[data-node="agent:${agent.hello.connection}"]`)).toContainText("MCP agent");
  await expect(map.locator(`[data-node="model:agent:${agent.hello.connection}"]`)).toHaveAttribute("data-where", "local");
  await expect(map.locator('[data-node="out:schematic"]')).toContainText("rc_filter");
  for (const id of ["in:chat", "in:mic", "in:ink", "in:scanner", "proc:ink", "proc:unit", "agent:chat", "out:board", "out:kicad"]) await expect(map.locator(`[data-node="${id}"]`)).toHaveCount(1);
  await expect(map.locator(".sm-leaves")).toContainText("What leaves this computer");
  await expect(map.locator(".sm-leaves")).toContainText("Tia: nothing leaves this computer.");
  await expect(map.locator(".sm-legend")).toContainText("commands");

  // Tia's path: her agent's wires are on it, Ben's edits aren't.
  const path = map.getByRole("button", { name: "Tia", exact: true });
  await path.hover();
  await path.click();
  await expect(map.locator(`[data-edge="agent:${agent.hello.connection}.cmd->server.cmd"]`)).toHaveAttribute("data-on", "1");
  await expect(map.locator(`[data-edge="client:${c.hello.connection}.cmd->server.cmd"]`)).toHaveAttribute("data-on", "0");

  // An edit makes Ben's wire glow.
  const r1 = Object.values((await c.call("state.get", {}))!.project.sheets).flatMap((d) => d.symbols).find((s) => s.fields.Reference === "R1")!;
  await c.call("dispatch", { commands: { type: "symbol.move", args: { uuid: r1.uuid, at: { x: r1.at.x + 2.54, y: r1.at.y } } } });
  await expect(map.locator(`[data-edge="client:${c.hello.connection}.cmd->server.cmd"] path[stroke-width="9"]`)).toHaveCount(1);

  // Someone joins: the map updates without asking.
  const tia = await connectSession(RPC, { kind: "human", id: "Tia" }, WebSocket as never, 5000, { kind: "phone" });
  await expect(map.locator(`[data-node="client:${tia.hello.connection}"]`)).toContainText("phone");

  if (process.env.ZHINU_SHOT) await map.screenshot({ path: process.env.ZHINU_SHOT });

  // Export as SVG: the picture has the nodes and the summary.
  const svgButton = map.getByRole("button", { name: "SVG" });
  await svgButton.hover();
  const [download] = await Promise.all([page.waitForEvent("download"), svgButton.click()]);
  const svg = readFileSync((await download.path())!, "utf8");
  expect(svg).toMatch(/^<svg/);
  expect(svg).toContain("Qixi server");
  expect(svg).toContain("nothing leaves this computer");
  // And as PNG.
  const pngButton = map.getByRole("button", { name: "PNG" });
  await pngButton.hover();
  const [png] = await Promise.all([page.waitForEvent("download"), pngButton.click()]);
  expect(readFileSync((await png.path())!).subarray(1, 4).toString()).toBe("PNG");

  for (const x of [c, agent, tia]) x.close();
});

// Also when the test stops halfway: the specs after this one expect no chat model.
let chatWas: ChatConfig | undefined;
test.afterEach(async () => {
  if (!chatWas) return;
  const c = await connectSession(RPC, ben, WebSocket as never);
  await c.call("chat.configure", { config: chatWas });
  chatWas = undefined;
  c.close();
});

test("session map layout (D0150, D0160): curved wires go round boxes, hover names both ends and fades the rest, drag a node, kept after reload, Reset layout", async ({ page }) => {
  const c = await connectSession(RPC, ben, WebSocket as never);
  // Ben's set-up on 2026-11-20: Claude Opus as the chat model, so the ink picture goes to its image input.
  chatWas = (await c.call("chat.status", {})).config;
  await c.call("chat.configure", { config: { provider: "anthropic", model: "claude-opus-5-5" } });
  await c.call("cell.open", { id: "fixture/rc_filter" });
  await page.goto("/?design=fixture/rc_filter");
  await expect(page.locator('.app:is([data-design="fixture/rc_filter"], [data-design="rc_filter"])')).toBeVisible({ timeout: 15_000 });
  await openMap(page);
  const map = page.locator(".session-map");
  const picture = map.locator('[data-edge="in:ink.picture->model:chat.image"]');
  await expect(picture).toHaveCount(1);

  // The default layout: every wire goes around the boxes.
  const edges = map.locator("[data-edge]");
  expect(await edges.count()).toBeGreaterThan(10);
  for (const n of await edges.evaluateAll((els) => els.map((e) => `${e.getAttribute("data-edge")}=${e.getAttribute("data-crossings")}`))) expect(n).toMatch(/=0$/);
  await expect(map.locator(".sm-crossing")).toHaveCount(0);
  // And on screen, too: no point along the ink picture wire is inside the Ink description box.
  const under = await page.evaluate(() => {
    const path = document.querySelector('[data-edge="in:ink.picture->model:chat.image"] path.sm-hit') as SVGPathElement;
    const box = (document.querySelector('[data-node="proc:ink"] > rect') as SVGRectElement).getBoundingClientRect();
    const m = path.getScreenCTM()!;
    let hits = 0;
    for (let l = 0; l <= path.getTotalLength(); l += 2) {
      const p = new DOMPoint(path.getPointAtLength(l).x, path.getPointAtLength(l).y).matrixTransform(m);
      if (p.x > box.left + 1 && p.x < box.right - 1 && p.y > box.top + 1 && p.y < box.bottom - 1) hits++;
    }
    return hits;
  });
  expect(under).toBe(0);
  // Every wire is a curve (D0160) and keeps out of every box but its own two; some bend round one through waypoints.
  const report = await page.evaluate(() => {
    const boxes = [...document.querySelectorAll(".session-map [data-node]")].map((n) => ({ id: n.getAttribute("data-node")!, r: (n.querySelector(":scope > rect") as SVGRectElement).getBoundingClientRect() }));
    const bad: string[] = [];
    let bent = 0;
    for (const g of document.querySelectorAll(".session-map [data-edge]")) {
      const id = g.getAttribute("data-edge")!;
      const path = g.querySelector("path.sm-hit") as SVGPathElement;
      if (!/^M [\d.-]+ [\d.-]+ C /.test(path.getAttribute("d")!)) bad.push(`${id}: not a curve`);
      if (Number(g.getAttribute("data-waypoints")) > 0) bent++;
      const [from, to] = id.split("->").map((s) => s.slice(0, s.lastIndexOf(".")));
      const m = path.getScreenCTM()!;
      for (let l = 0; l <= path.getTotalLength(); l += 3) {
        const pt = path.getPointAtLength(l);
        const p = new DOMPoint(pt.x, pt.y).matrixTransform(m);
        for (const b of boxes) if (b.id !== from && b.id !== to && p.x > b.r.left + 1 && p.x < b.r.right - 1 && p.y > b.r.top + 1 && p.y < b.r.bottom - 1) bad.push(`${id} under ${b.id}`);
      }
    }
    return { bad: [...new Set(bad)], bent };
  });
  expect(report.bad).toEqual([]);
  expect(report.bent).toBeGreaterThan(0);
  // Slightly see-through, so crossings read.
  await expect(picture.locator("path").nth(0)).toHaveAttribute("stroke-opacity", "0.85");

  // Hovering a node brightens its wires and fades the rest.
  // The map is a Settings section now (D0438): bring the node into view before moving the mouse by page coordinates.
  await map.locator('[data-node="proc:ink"]').scrollIntoViewIfNeeded();
  const inkBox = (await map.locator('[data-node="proc:ink"]').boundingBox())!;
  await page.mouse.move(inkBox.x + inkBox.width / 2, inkBox.y + inkBox.height / 2); // the node is small in a Settings section: its middle, not 20 px down
  await expect(map.locator('[data-edge="in:ink.strokes->proc:ink.strokes"]')).toHaveAttribute("data-focus", "1");
  await expect(picture).toHaveAttribute("data-focus", "0");
  await page.mouse.move(2, 2);
  await expect(picture).not.toHaveAttribute("data-focus", /./);

  // Hovering a wire lights it end to end and names both ends.
  // Hover a point on the wire itself (the middle of its bounding box needn't be on a routed wire).
  const mid = await map.locator('[data-edge="in:ink.picture->model:chat.image"] .sm-hit').evaluate((el) => {
    const path = el as SVGPathElement;
    const pt = path.getPointAtLength(path.getTotalLength() / 2);
    const p = new DOMPoint(pt.x, pt.y).matrixTransform(path.getScreenCTM()!);
    return { x: p.x, y: p.y };
  });
  await page.mouse.move(mid.x, mid.y);
  await expect(map.locator('.sm-hover[data-hover="in:ink.picture->model:chat.image"]')).toHaveCount(1);
  await expect(picture).toHaveAttribute("data-focus", "1");
  await expect(map.locator(".sm-edge-tip")).toContainText("Ink / pen · picture → claude-opus-5-5 · image");

  // Drag Ink description down: its wires follow.
  const ink = map.locator('[data-node="proc:ink"]');
  const before = await ink.getAttribute("transform");
  const strokesBefore = await map.locator('[data-edge="in:ink.strokes->proc:ink.strokes"] path').first().getAttribute("d");
  await ink.scrollIntoViewIfNeeded();
  const bb = (await ink.boundingBox())!;
  await page.mouse.move(bb.x + bb.width / 2, bb.y + 8);
  await page.mouse.down();
  for (let i = 1; i <= 8; i++) await page.mouse.move(bb.x + bb.width / 2 + i * 4, bb.y + 8 + i * 25);
  await page.mouse.up();
  const after = await ink.getAttribute("transform");
  expect(after).not.toBe(before);
  await expect.poll(() => map.locator('[data-edge="in:ink.strokes->proc:ink.strokes"] path').first().getAttribute("d")).not.toBe(strokesBefore);
  // A drag isn't a click: no details opened.
  await expect(map.locator(".sm-detail")).toHaveCount(0);

  // Kept after a reload (this browser, this design).
  await page.reload();
  await expect(page.locator('.app:is([data-design="fixture/rc_filter"], [data-design="rc_filter"])')).toBeVisible({ timeout: 15_000 });
  if (!(await map.isVisible())) await openMap(page);
  await expect(ink).toHaveAttribute("transform", after!);

  // Reset layout puts it back.
  const reset = map.getByRole("button", { name: "Reset layout" });
  await reset.hover();
  await reset.click();
  await expect(ink).toHaveAttribute("transform", before!);
  await expect(reset).toBeDisabled();
  // A click (no movement) still selects.
  await ink.click();
  await expect(map.locator(".sm-detail")).toContainText("Ink description");

  c.close();
});

test("session map offline: no session, so no marker and no Session map button (D0438: the map is in Settings, which needs the session)", async ({ page }) => {
  await page.goto(`http://localhost:${Number(process.env["ZHINU_E2E_PORT"] ?? 5190) + 1}/`);
  await expect(page.locator(".conn-offline")).toBeVisible({ timeout: 15_000 });
  await expect(page.getByRole("button", { name: "What leaves this computer: open the session map in Settings" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Session map", exact: true })).toHaveCount(0);
});
