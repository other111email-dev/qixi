/**
 * Changing text in the Code window and the file viewer (batch 46 item 15, D0534): typing, saving, undo, what isn't saved
 * yet, someone else's change meanwhile, breakpoints that keep their lines, a run that goes on with what was built, and a
 * second cell whose program has the same name. The program ships built, so only the build at the end needs the Arduino tools.
 */
import { byCell } from "./cell-id.ts";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, type Page, test } from "@playwright/test";
import { type Actor, connectSession } from "@zhinu/core";

const RPC = `ws://localhost:${process.env["ZHINU_E2E_PORT"] ?? 5190}/rpc`;
const ben: Actor = { kind: "human", id: "Ben" };
const bot: Actor = { kind: "agent", id: "code-e2e", model: "test-model", provider: "playwright (not an AI)", onBehalfOf: "Ben" };
const CELL = "knob-dimmer", OTHER = "fixture/knob_dimmer", P = "knob-dimmer", INO = "knob-dimmer.ino";

/** Pictures to look at, in light and dark: ZHINU_SHOTS=<folder>. */
const shot = async (page: Page, name: string) => {
  const dir = process.env["ZHINU_SHOTS"];
  if (!dir) return;
  for (const colorScheme of ["light", "dark"] as const) {
    await page.emulateMedia({ colorScheme });
    await page.screenshot({ path: join(dir, `${name}-${colorScheme}.png`) });
  }
  await page.emulateMedia({ colorScheme: "light" });
};

test("text is typed, saved and undone; another's change is shown, not lost; a run keeps what was built (D0534)", async ({ page }) => {
  test.setTimeout(180_000);
  const c = await connectSession(RPC, ben, WebSocket as never), a = await connectSession(RPC, bot, WebSocket as never);
  await c.call("examples.add", { id: "knob-dimmer" });
  for (const x of [c, a]) await x.call("cell.open", { id: CELL });
  const kb = (await c.call("files.list", {})).workspace!, disk = (rel: string) => readFileSync(join(kb, "projects/knob-dimmer/knob-dimmer", rel), "utf8");
  const saved = () => disk(`views/code/${P}/${INO}`), first = saved();
  /** What an agent does: read, then write with the hash it read. */
  const agentWrites = async (change: (t: string) => string, why: string) => {
    const f = await a.call("code.read", { program: P, file: INO });
    await a.call("code.write", { program: P, files: { [INO]: change(f.text) }, fileHashes: { [INO]: f.hash }, why });
  };

  await page.goto(`/?design=${CELL}`);
  await expect(page.locator(".conn-live")).toBeVisible();
  await expect(page.locator(`.app${byCell("data-design", CELL)}`)).toBeVisible({ timeout: 15_000 });
  const openCode = () => page.evaluate(() => window.dispatchEvent(new CustomEvent("zhinu-code", { detail: { line: 1, v: Date.now() } })));
  await openCode();
  const w = page.getByTestId("code-window"), text = w.locator(".cm-content"), state = w.getByTestId("save-state"), save = w.getByRole("button", { name: "Save", exact: true });
  await expect(state).toHaveText("Saved");
  await page.locator(".dv-groupview", { has: w }).getByRole("button", { name: "Maximise" }).click();

  // Typing: letters are text here, not the window's keys.
  await text.locator(".cm-line").first().click();
  await page.keyboard.press("Control+Home");
  await page.keyboard.type("// a run by Ben ");
  await page.keyboard.press("Enter");
  await expect(state).toHaveText("Not saved");
  expect((await c.call("live.state", {})).state).toBeNull();
  expect(saved()).toBe(first);
  await page.keyboard.press("Control+z");
  await page.keyboard.press("Control+z");
  await expect(state).toHaveText("Saved");
  await page.keyboard.press("Control+y");
  await page.keyboard.press("Control+y");
  await expect(state).toHaveText("Not saved");
  // Another view in front loses nothing, undo neither.
  await w.getByRole("button", { name: "Summary", exact: true }).click();
  await w.getByRole("button", { name: "Source", exact: true }).click();
  await expect(state).toHaveText("Not saved");
  await text.locator(".cm-line").first().click();
  await page.keyboard.press("Control+s");
  await expect(state).toHaveText("Saved");
  expect(saved()).toBe(`// a run by Ben \n${first}`);
  await expect(w.getByText(/^Last changed by /)).toBeVisible();

  // Someone else's change with nothing typed here just shows, and isn't this person's to undo.
  await agentWrites((t) => t.replace("// a run by Ben \n", "// by an agent\n"), "a clearer heading");
  await expect(text.locator(".cm-line").first()).toHaveText("// by an agent");
  await expect(state).toHaveText("Saved");
  await expect(w.getByText(/^Last changed by an AI \(test-model\).*a clearer heading$/)).toBeVisible();

  // While something is typed, both stay until the person chooses.
  await page.keyboard.press("Control+Home");
  await page.keyboard.type("// mine\n");
  await agentWrites((t) => `// theirs\n${t}`, "meanwhile");
  const alert = w.getByRole("alert");
  await expect(alert).toContainText("knob-dimmer.ino was changed while you were typing, by an AI (test-model)");
  await expect(alert).toContainText("meanwhile");
  await expect(save).toBeDisabled();
  await page.keyboard.press("Control+s");
  expect(saved()).toContain("// theirs");
  await alert.getByRole("button", { name: "Show the difference" }).click();
  const diff = w.getByRole("region", { name: "The difference" });
  await expect(diff.locator(".gone").last()).toContainText("// theirs");
  await expect(diff.locator(".new").last()).toContainText("// mine");
  await shot(page, "conflict");
  await alert.getByRole("button", { name: "Take theirs" }).click();
  await expect(text.locator(".cm-line").first()).toHaveText("// theirs");
  await expect(state).toHaveText("Saved");
  await text.locator(".cm-line").first().click();
  await page.keyboard.press("Control+z");
  await expect(text.locator(".cm-line").first()).toHaveText("// mine");
  await expect(state).toHaveText("Not saved");
  await agentWrites((t) => `${t}// more\n`, "again");
  await alert.getByRole("button", { name: "Keep mine" }).click();
  await expect(alert).toHaveCount(0);
  await save.click();
  await expect(state).toHaveText("Saved");
  expect(saved()).toBe(`// mine\n// by an agent\n${first}`);

  // A breakpoint stays at its line, before and after the save.
  await agentWrites(() => first, "as it was");
  await expect(text.locator(".cm-line").first()).toHaveText(first.split("\n")[0]!);
  const line = first.split("\n").findIndex((l) => l.includes("analogWrite")) + 1, breaks = async () => (await c.call("code.breaks", { program: P })).breaks[INO];
  await w.getByTitle(`Stop the run at line ${line} (F9)`).click();
  await expect.poll(breaks).toEqual([line]);
  await w.getByRole("button", { name: /^Play/ }).click();
  await expect(w.locator(".code-now")).toContainText("analogWrite", { timeout: 60_000 });
  await text.locator(".cm-line").first().click();
  await page.keyboard.press("Control+Home");
  await page.keyboard.type("// one line more\n");
  await expect(w.getByTitle(`Remove the breakpoint on line ${line + 1} (F9)`)).toBeVisible();
  await expect(w.locator(".code-now")).toContainText("analogWrite");
  const newer = w.getByTestId("code-newer");
  await expect(newer).toContainText("The text is newer than what runs.");
  await expect(w.getByTestId("code-clock")).toContainText(`before line ${line + 1}`);
  await shot(page, "unsaved-while-running");
  await page.keyboard.press("Control+s");
  await expect.poll(breaks).toEqual([line + 1]);
  // Saved, not built: the run is of the text before, so its line isn't pointed at in this one (review 8).
  await expect(newer).toContainText("no line or value is marked here");
  await expect(w.locator(".code-now")).toHaveCount(0);
  expect((await c.call("live.state", {})).state).toMatchObject({ status: "paused", program: P });
  await shot(page, "saved-while-running");

  // Closing asks; No keeps the window and the text.
  await text.locator(".cm-line").first().click();
  await page.keyboard.type("x");
  const asked: string[] = [];
  page.once("dialog", (d) => (asked.push(d.message()), void d.dismiss()));
  await page.locator(".dv-groupview", { has: w }).getByRole("button", { name: "Close", exact: true }).click();
  await expect.poll(() => asked).toEqual([`${INO} isn't saved. Close it and lose what you typed?`]);
  await expect(state).toHaveText("Not saved");

  // Another cell with a program of the same name: no run of the first one's, and the unsaved text is said (review 5).
  await c.call("cell.open", { id: OTHER });
  await c.call("code.write", { program: P, main: INO, files: { [INO]: first } });
  await page.evaluate((cell) => window.dispatchEvent(new CustomEvent("zhinu-open-cell-front", { detail: { cell } })), OTHER);
  await expect(page.locator(`.app${byCell("data-design", OTHER)}`)).toBeVisible({ timeout: 15_000 });
  await expect(w.getByText(/Not saved yet:.*knob-dimmer\.ino in .*Open that cell to save it/)).toBeVisible();
  await w.getByRole("button", { name: "Source", exact: true }).click();
  await expect(state).toHaveText("Saved");
  await expect(w.getByTestId("code-clock")).toHaveCount(0);
  await expect(w.locator(".code-now")).toHaveCount(0);
  await page.evaluate((cell) => window.dispatchEvent(new CustomEvent("zhinu-open-cell-front", { detail: { cell } })), CELL);
  await expect(page.locator(`.app${byCell("data-design", CELL)}`)).toBeVisible({ timeout: 15_000 });
  await w.getByRole("button", { name: "Source", exact: true }).click();
  await expect(state).toHaveText("Not saved");
  await expect(w.getByTestId("code-clock")).toBeVisible();
  await c.call("cell.open", { id: CELL });
  // What is typed goes into the build, and the breakpoint holds in the new run.
  if (!(await c.call("code.list", {})).noBuild) {
    await newer.getByRole("button", { name: "Save, build and start again" }).click();
    await expect(w.locator(".code-now")).toContainText("analogWrite", { timeout: 60_000 });
    await expect(state).toHaveText("Saved");
    await expect(newer).toHaveCount(0);
    await expect(w.getByTestId("code-clock")).toContainText(`before line ${line + 1}`);
    expect((await c.call("code.list", {})).programs.find((x) => x.name === P)!.buildState).toBe("current");
  }
  await c.call("live.do", { do: "stop" });

  // Leaving the page asks too.
  await text.locator(".cm-line").first().click();
  await page.keyboard.type("y");
  await expect(state).toHaveText("Not saved");
  const kinds: string[] = [];
  page.once("dialog", (d) => (kinds.push(d.type()), void d.accept()));
  await page.reload();
  expect(kinds).toEqual(["beforeunload"]);
  await expect(page.locator(".conn-live")).toBeVisible();

  // The README, in the file viewer.
  await c.call("view.openFile", { root: "kb", file: "projects/knob-dimmer/knob-dimmer/README.md" });
  const file = page.locator(".dv-groupview", { has: page.locator(".code") });
  await page.getByRole("button", { name: "Source", exact: true }).last().click();
  await file.locator(".cm-line").last().click();
  await page.keyboard.press("Control+End");
  await page.keyboard.type("\nTried on the bench.\n");
  await expect(file.getByTestId("save-state")).toHaveText("Not saved");
  await shot(page, "readme");
  await page.keyboard.press("Control+s");
  await expect(file.getByTestId("save-state")).toHaveText("Saved");
  expect(disk("README.md")).toContain("Tried on the bench.");
  const history = (await c.call("query.history", {})).filter((b) => b.area === "files");
  expect(history.at(-1)).toMatchObject({ actor: { kind: "human" }, changes: [{ text: "Changed README.md" }] });
  // What Qixi makes itself says so.
  await c.call("view.openFile", { root: "kb", file: `projects/knob-dimmer/knob-dimmer/views/code/${P}/code.json` });
  await expect(page.getByText("Read-only. Qixi keeps this file for the Code window.")).toBeVisible();
  a.close();
  c.close();
});
