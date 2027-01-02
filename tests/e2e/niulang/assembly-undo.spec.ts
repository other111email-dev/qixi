/**
 * Undo your own covers assemblies (batch 17 item 1, Niulang D0117): in the app, New assembly… then Ctrl+Z takes it
 * out (its folder too) and Ctrl+Y brings it back; Keep this angle, then Ctrl+Z puts the part back; From / To on the
 * Drive row are stored on the joint (D0119) and Ctrl+Z takes them back. The mates a helper made (another person)
 * stay: Ctrl+Z is yours only.
 * Run: cd tests/e2e && npx playwright test -c niulang/playwright.config.ts --workers=1 assembly-undo.spec.ts
 */
import { existsSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, type Page, test } from "@playwright/test";
import { connectSession } from "@zhinu/core";
import { cellMenu } from "./workspace.ts";

const PORT = Number(process.env.NIULANG_E2E_PORT ?? 5203);
type Client = { call(m: string, p: unknown): Promise<unknown>; close(): void };
const session = (actor: Record<string, string>) => connectSession(`ws://localhost:${PORT}/rpc`, actor as never, WebSocket as never) as unknown as Promise<Client>;
// Someone else (not the person at this computer): their changes are not on the app's undo stack.
const helper = { kind: "human", id: "E2E helper" };
const root = () => readFileSync(join(tmpdir(), `niulang-e2e-root-${PORT}`), "utf8").trim();
const plate = { title: "Rectangle 40 × 20", elements: [
  { id: "bottom", type: "line", from: [0, 0], to: [40, 0] }, { id: "right", type: "line", from: [40, 0], to: [40, 20] },
  { id: "top", type: "line", from: [40, 20], to: [0, 20] }, { id: "left", type: "line", from: [0, 20], to: [0, 0] },
  { id: "hole1", type: "circle", center: [5, 10], radius: 2 },
] };
const loaded = (page: Page) => expect(page.getByTestId("viewer")).not.toHaveAttribute("data-loaded", "0", { timeout: 60_000 });
const IDS = ["e2e-undo-a", "e2e-undo-b", "e2e-undo-hinge", "e2e-quick-a", "e2e-quick-b", "e2e-quick-hinge"];

test.afterAll(() => {
  for (const id of IDS) rmSync(join(root(), "projects", id), { recursive: true, force: true });
});

test("Niulang: Ctrl+Z undoes making an assembly, Keep this angle and drive limits; others' mates stay", async ({ page }) => {
  test.setTimeout(240_000);
  const h = await session(helper);
  await h.call("niulang.pad", { item: "e2e-undo-a", itemTitle: "Undo plate A", sketch: plate, length: 2 });
  await h.call("niulang.pad", { item: "e2e-undo-b", itemTitle: "Undo plate B", sketch: plate, length: 2 });

  await page.addInitScript(() => localStorage.setItem("niulang.theme", "light"));
  await page.goto("/?item=e2e-undo-a");
  await loaded(page);
  const say = page.locator(".nl-error");
  const undo = async (key = "Control+z") => {
    await page.getByTestId("viewer").click({ position: { x: 5, y: 5 } });
    await page.keyboard.press(key);
  };

  // New assembly… in the app, then Ctrl+Z: it goes, with the project folder made for it.
  await cellMenu(page, "Undo plate A", "New assembly…");
  const form = page.getByRole("form", { name: "New assembly" });
  await form.getByLabel("Assembly title").fill("E2E undo hinge");
  await form.getByRole("button", { name: "Undo plate B", exact: true }).click();
  await form.getByRole("button", { name: "Make it" }).click();
  await expect(page).toHaveURL(/item=e2e-undo-hinge/, { timeout: 30_000 });
  await loaded(page);
  const hinge = join(root(), "projects", "e2e-undo-hinge");
  // The v7 files (batch 27 e18): an assembly view is views/assembly/assembly.jsonl.
  expect(existsSync(join(hinge, "e2e-undo-hinge.cell", "views", "assembly", "assembly.jsonl"))).toBe(true);
  await undo();
  await expect(say).toContainText("Undid: made assembly E2E undo hinge (you)", { timeout: 30_000 });
  await expect.poll(() => existsSync(hinge)).toBe(false);
  await undo("Control+y");
  await expect(say).toContainText("Redid: made assembly E2E undo hinge (you)", { timeout: 30_000 });
  await expect.poll(() => existsSync(join(hinge, "e2e-undo-hinge.cell", "views", "assembly", "assembly.jsonl"))).toBe(true);
  await page.goto("/?item=e2e-undo-hinge");
  await loaded(page);

  // The helper's hinge mates (not on the app's undo stack).
  const end = (instance: string, ref: string) => ({ instance, ref });
  await h.call("niulang.mate.add", { assembly: "e2e-undo-hinge", mate: { mate: "concentric", title: "Pin", a: end("e2e-undo-b", "Pad 1 side hole1"), b: end("e2e-undo-a", "Pad 1 side hole1") } });
  await h.call("niulang.mate.add", { assembly: "e2e-undo-hinge", mate: { mate: "coincident", title: "B on A", a: end("e2e-undo-b", "Pad 1 start face"), b: end("e2e-undo-a", "Pad 1 end face") } });
  const asmFile = join(hinge, "e2e-undo-hinge.cell", "views", "assembly", "assembly.jsonl");
  const placed = readFileSync(asmFile, "utf8");

  // Keep this angle in the app, then Ctrl+Z: the part goes back where it was.
  const row = page.getByTestId("drive-row");
  await expect(row.getByLabel("What to drive").locator("option", { hasText: "B on A" })).toHaveCount(1, { timeout: 30_000 });
  await row.getByLabel("What to drive").selectOption({ label: "Undo plate B: turn about Pad 1 side hole1's axis" });
  await row.getByTestId("drive-slider").fill("30");
  await expect(row.getByTestId("drive-value")).toHaveText("30°");
  await row.getByTestId("drive-keep").click();
  await expect.poll(() => readFileSync(asmFile, "utf8") !== placed, { timeout: 30_000 }).toBe(true);
  await undo();
  await expect(say).toContainText(/Undid: kept Undo plate B: turn about .* at 30° \(you\)/, { timeout: 30_000 });
  expect(readFileSync(asmFile, "utf8")).toBe(placed);

  // From / To: stored on the joint (another window, the agent and clash.sweep see them); Ctrl+Z takes them back.
  // The undo's reload re-opens the drive from the stored positions: wait for it before typing (else Enter lands on a fresh field).
  await expect(row.getByTestId("drive-value")).toHaveText("0°", { timeout: 30_000 });
  await page.waitForTimeout(500);
  await row.getByLabel("To (°)").fill("60");
  await row.getByLabel("To (°)").press("Enter");
  await expect(row.getByLabel("To (°)")).toHaveValue("60");
  const limits = async () => ((await h.call("niulang.mates.get", { assembly: "e2e-undo-hinge" })) as { limits?: Record<string, { min: number; max: number }> }).limits;
  await expect.poll(limits, { timeout: 30_000 }).toEqual({ "free:e2e-undo-b:0": { min: -180, max: 60 } });
  await undo();
  await expect(say).toContainText(/Undid: set the limits of Undo plate B: turn .* to -180–60° \(you\)/, { timeout: 30_000 });
  await expect.poll(limits, { timeout: 30_000 }).toBeUndefined();

  // The helper's mates are still there: Ctrl+Z only ever took the app's own changes.
  const mates = (await h.call("niulang.mates.get", { assembly: "e2e-undo-hinge" })) as { mates: { title: string }[] };
  expect(mates.mates.map((m) => m.title).sort()).toEqual(["B on A", "Pin"]);
  h.close();
});

/**
 * Ctrl+Z before the page has read the assembly after Keep this angle (batch 46; seen once on GitHub: the row stayed at
 * 30°). The read after the keep is dropped for the newer one after the undo, which finds the parts where the page last
 * had them: the row and the picture must still go back to the stored positions. The order is forced here: the answers
 * to every read sent after the keep are held until the one after the undo was asked for too.
 */
test("Niulang: Ctrl+Z before the kept angle was read puts the drive row back", async ({ page }) => {
  test.setTimeout(180_000);
  const h = await session(helper), asm = "e2e-quick-hinge";
  await h.call("niulang.pad", { item: "e2e-quick-a", itemTitle: "Quick plate A", sketch: plate, length: 2 });
  await h.call("niulang.pad", { item: "e2e-quick-b", itemTitle: "Quick plate B", sketch: plate, length: 2 });
  await h.call("niulang.assembly.create", { id: asm, title: "E2E quick hinge", parts: [{ item: "e2e-quick-a" }, { item: "e2e-quick-b" }] });
  const end = (instance: string, ref: string) => ({ instance, ref });
  await h.call("niulang.mate.add", { assembly: asm, mate: { mate: "concentric", title: "Pin", a: end("e2e-quick-b", "Pad 1 side hole1"), b: end("e2e-quick-a", "Pad 1 side hole1") } });
  await h.call("niulang.mate.add", { assembly: asm, mate: { mate: "coincident", title: "B on A", a: end("e2e-quick-b", "Pad 1 start face"), b: end("e2e-quick-a", "Pad 1 end face") } });

  // What the page asks and hears, in order; the answers to niulang.open wait while `hold` is on.
  const seen: string[] = [], methods = new Map<number, string>(), held: (() => void)[] = [];
  let hold = false;
  await page.routeWebSocket(/\/rpc$/, (ws) => {
    const server = ws.connectToServer();
    const read = (m: string | Buffer) => { try { return JSON.parse(String(m)) as { id?: number; method?: string }; } catch { return {}; } };
    ws.onMessage((m) => {
      const { id, method } = read(m);
      if (id !== undefined && method) { methods.set(id, method); seen.push(`ask ${method}`); }
      server.send(m);
    });
    server.onMessage((m) => {
      const { id } = read(m), method = id === undefined ? undefined : methods.get(id);
      if (hold && method === "niulang.open") { held.push(() => ws.send(m)); return; }
      if (method) seen.push(`answer ${method}`);
      ws.send(m);
    });
  });
  /** How often the page asked for the assembly after the last answer to `method` (-1: not answered yet). */
  const readsAfter = (method: string) => {
    const at = seen.lastIndexOf(`answer ${method}`);
    return at < 0 ? -1 : seen.slice(at).filter((x) => x === "ask niulang.open").length;
  };

  await page.addInitScript(() => localStorage.setItem("niulang.theme", "light"));
  await page.goto(`/?item=${asm}`);
  await loaded(page);
  const row = page.getByTestId("drive-row");
  await expect(row.getByLabel("What to drive").locator("option", { hasText: "B on A" })).toHaveCount(1, { timeout: 30_000 });
  await row.getByLabel("What to drive").selectOption({ label: "Quick plate B: turn about Pad 1 side hole1's axis" });
  await row.getByTestId("drive-slider").fill("30");
  await expect(row.getByTestId("drive-value")).toHaveText("30°");

  hold = true;
  await row.getByTestId("drive-keep").click();
  await expect.poll(() => readsAfter("niulang.drive"), { timeout: 30_000 }).toBeGreaterThan(0);
  await page.getByTestId("viewer").click({ position: { x: 5, y: 5 } });
  await page.keyboard.press("Control+z");
  await expect.poll(() => readsAfter("niulang.undo"), { timeout: 30_000 }).toBeGreaterThan(0);
  await expect(row.getByTestId("drive-value")).toHaveText("30°"); // nothing read yet
  hold = false;
  for (const send of held.splice(0)) send();
  await expect(row.getByTestId("drive-value")).toHaveText("0°", { timeout: 30_000 });
  h.close();
});
