/**
 * The as-built layer and traveler scans (D0119): a scanner "types" a serial
 * anywhere in the app, the chat answers with the unit's record (`/unit`, no
 * model, D0148) and its bodge wire and value change are drawn over the
 * schematic; an unknown serial offers to create the unit from the open design.
 */
import { expect, test } from "@playwright/test";
import { type Actor, connectSession } from "@zhinu/core";
import { scan } from "./scan.ts";
import { addonsOn, offReason } from "./features.ts";

// An add-on's spec (D0127): skipped in the core-only pass.
test.skip(!addonsOn("units"), offReason("units"));

const ben: Actor = { kind: "human", id: "Ben" };
const part = (ref: string, value: string) => `[\n${ref}\nFP\n${value}\n\n\n\n]\n`;
const net = (name: string, ...pins: string[]) => `(\n${name}\n${pins.join("\n")}\n)\n`;

test("scanning a serial opens its record and draws its bodge wire and value change on the schematic", async ({ page, baseURL }) => {
  const RPC = `${baseURL!.replace(/^http/, "ws")}/rpc`;
  const s = await connectSession(RPC, ben, WebSocket as never);
  // Names of their own, so the spec runs again on the same server (--repeat-each).
  const tag = Date.now().toString(36).slice(-5).toUpperCase();
  const [known, unknown] = [`SB-${tag}1`, `SB-${tag}9`];
  const name = `sensorboard-${tag.toLowerCase()}`;
  const d = await s.call("cell.importNetlist", { another: true, name, text: part("U3", "MCU") + part("R12", "10k") + part("R5", "10k") + net("SENSE", "U3-7", "R5-2") + net("PULL", "R12-1", "R5-1") + net("GND", "R12-2", "U3-1") });
  await s.call("units.create", { type: "board", serial: known, item: `projects/${name}.cell/views/schematic` });
  await s.call("units.log", { serial: known, event: { kind: "rework", action: "wire", from: "U3.7", to: "R12.1", text: "pull-up path" } });
  await s.call("units.log", { serial: known, event: { kind: "rework", action: "value", ref: "R5", value: "4k7", text: "erratum 3" } });
  // This workspace's serials start with SB-: a scan that looks like one and has no record is offered for creation.
  await s.call("units.config", { set: { prefix: "SB-" } });
  s.close();

  await page.goto(`/?design=${encodeURIComponent(d.designId)}`);
  await expect(page.locator(".conn-live")).toBeVisible();
  await page.locator("canvas.viewer").first().click({ position: { x: 5, y: 5 } });
  await expect(page.getByRole("region", { name: /As built/ })).toHaveCount(0);

  // A scanner: a fast burst of keys ending in Enter.
  await scan(page, known);

  const legend = page.getByRole("region", { name: `As built: ${known}` });
  await expect(legend).toBeVisible();
  await expect(legend).toContainText("bodge U3.7 → R12.1");
  await expect(legend).toContainText("R5: 4k7 (was 10k)");
  await expect(legend).toContainText("Ben");
  await expect(legend).not.toContainText("not on this sheet");
  // The chat answers /unit with its record (no Units window, D0148), the same rework listed.
  const chat = page.locator(".chat");
  await expect(chat.locator(".msg-user .said-words").last()).toHaveText(`/unit ${known}`);
  const answer = chat.locator(".msg-ai:not(.chat-welcome)").last();
  await expect(answer).toContainText("Rework in effect (2)");
  await expect(answer).toContainText("wire U3.7 → R12.1: pull-up path");
  await expect(chat.getByRole("button", { name: "record.md" }).last()).toBeVisible();
  await page.screenshot({ path: process.env.ZHINU_SHOTS ? `${process.env.ZHINU_SHOTS}/asbuilt.png` : "test-results/asbuilt.png" });

  // The overlay can be hidden, and a legend row shows the unit's record in the chat again.
  await legend.getByRole("button", { name: "Hide", exact: true }).click();
  await expect(legend).not.toContainText("bodge U3.7");
  await legend.getByRole("button", { name: "Show", exact: true }).click();
  const asked = await chat.locator(".msg-user").count();
  await legend.getByRole("button", { name: /bodge U3.7/ }).click();
  await expect(chat.locator(".msg-user")).toHaveCount(asked + 1);

  // An unknown serial offers to create the unit from the open design.
  await page.locator("canvas.viewer").first().click({ position: { x: 5, y: 5 } });
  await scan(page, unknown);
  await expect(chat.locator(".msg-error").last()).toContainText(`No unit ${unknown}`);
  await chat.getByRole("button", { name: "Create board" }).last().click();
  await expect(page.getByRole("region", { name: `As built: ${unknown}` })).toContainText("No rework in effect");
  await expect(chat.getByRole("button", { name: unknown, exact: true }).last()).toBeVisible();

  // The scans set this person's unit context on the (shared) server: leave it as found.
  const done = await connectSession(RPC, ben, WebSocket as never);
  await done.call("unit.clear", {});
  await done.call("units.config", { set: {} });
  done.close();
});
