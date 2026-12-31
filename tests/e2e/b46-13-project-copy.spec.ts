/**
 * A project to another Qixi and back as one file (batch 46 item 13, Q0063): made and downloaded from the Workspace,
 * changed here, then taken in: shown as different, mine kept by default, theirs brought in beside it.
 */
import { expect, test } from "@playwright/test";
import { type Actor, connectSession } from "@zhinu/core";

const RPC = `ws://localhost:${process.env["ZHINU_E2E_PORT"] ?? 5190}/rpc`;
const ben: Actor = { kind: "human", id: "Ben" };
const SHOTS = process.env["B46_13_SHOTS"];

test("a project's file: made, downloaded, and taken in beside the changed cell (Q0063)", async ({ page }) => {
  test.setTimeout(90_000);
  const shot = async (name: string) => void (SHOTS && (await page.screenshot({ path: `${SHOTS}/${name}.png` })));
  const c = await connectSession(RPC, ben, WebSocket as never);
  const { designId: id } = await c.call("cell.create", { name: "travel-lamp", project: "travel" });
  await c.call("cell.open", { id });
  await c.call("dispatch", { commands: { type: "sim.file.write", args: { name: "op", text: "Lamp\n.op\n.end\n" } } });
  await page.goto(`/?design=${id}`);
  await expect(page.locator(".conn-live")).toBeVisible();

  // Out: right-click the cell in the Workspace.
  await page.getByRole("tab", { name: "Workspace" }).click();
  await page.getByRole("tree", { name: "Workspace" }).getByRole("treeitem", { name: /^travel-lamp/ }).first().click({ button: "right" });
  await page.getByRole("menuitem", { name: "Copy its project to another Qixi…" }).click();
  const send = page.getByRole("dialog", { name: "Copy a project to another Qixi" });
  await expect(send.getByLabel("Project", { exact: true })).toHaveValue("travel");
  await shot("send");
  const downloading = page.waitForEvent("download");
  await send.getByRole("button", { name: "Make the file" }).click();
  const file = await downloading;
  expect(file.suggestedFilename()).toMatch(/^travel-\d{4}-\d\d-\d\d\.qixi$/);
  await expect(send).toContainText("AI keys, sign-in data, invites");
  await shot("made");
  await send.getByRole("button", { name: "Done" }).click();

  // The cell changes here; the file has the older one.
  await c.call("dispatch", { commands: { type: "sim.file.write", args: { name: "op", text: "Lamp, changed here\n.op\n.end\n" } } });
  await page.waitForTimeout(1500); // saved

  // In: Add a cell…, From another Qixi.
  await page.getByTestId("tree-link-add-cell").click();
  const form = page.getByRole("form", { name: "Add a cell" });
  await form.getByRole("radio", { name: "From another Qixi" }).click();
  await shot("add-a-cell");
  await page.getByLabel("Project file from another Qixi").setInputFiles(await file.path());
  const take = page.getByRole("dialog", { name: /^Take in/ });
  const item = take.locator('[data-key="cell:travel-lamp"]');
  await expect(item).toContainText("Different");
  await expect(item.getByRole("radio", { name: "Keep mine" })).toHaveAttribute("aria-checked", "true");
  await expect(take).toContainText("Only take in files from your own machines or from people you trust: a simulation in it may run commands on this computer.");
  await expect(take.getByRole("button", { name: "Take in" })).toBeDisabled();
  await item.getByRole("radio", { name: "Take theirs" }).click();
  await expect(item).toContainText("delete the one that came in, then restore yours from the trash");
  await item.getByRole("radio", { name: "Keep both" }).click();
  await expect(item).toContainText("travel-lamp-2");
  await shot("take-in");
  await take.getByRole("button", { name: "Take in" }).click();
  const done = page.getByRole("dialog", { name: /^Taken in/ });
  await expect(done.getByRole("button", { name: "Open" })).toBeVisible();
  await expect(page.getByRole("tree", { name: "Workspace" }).getByRole("treeitem", { name: /^travel-lamp-2/ })).toBeVisible();
  await shot("taken-in");
  expect((await c.call("projects.list", {})).find((p) => p.folder === "travel")?.items.length).toBe(2);
  await done.getByRole("button", { name: "Done" }).click();

  // Something that isn't such a file says so.
  await page.getByTestId("tree-link-add-cell").click();
  await form.getByRole("radio", { name: "From another Qixi" }).click();
  await page.getByLabel("Project file from another Qixi").setInputFiles({ name: "x.qixi", mimeType: "application/octet-stream", buffer: Buffer.from("not a project") });
  await expect(take.getByRole("alert")).toContainText("Nothing was changed");
  await shot("refused");
  c.close();
});
