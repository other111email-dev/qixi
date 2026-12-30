/**
 * Ink on a part a joint has turned (Niulang 0269), the same steps for Niulang's page and the one Qixi page: a wheel on a
 * plate's pin, driven from the Drive row; a line drawn on it, given another colour, dragged, erased and undone. What the
 * file has of it is compared with where the wheel stands in the assembly.
 */
import { expect, type Page } from "@playwright/test";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type Call = (m: string, p: unknown) => Promise<any>;
export type P3 = [number, number, number];
type Hook = { project(p: number[]): { x: number; y: number }; setCamera(c: unknown): void; pose(i: string): { rotate: number[] } | undefined };
export type Mark = { id: string; space: { size: [number, number] }; strokes: { id: string; color: string; points: { x: number; y: number }[] }[]; world?: { kind: string; lost?: boolean; points: number[][] }[] };

const line = (id: string, from: number[], to: number[]) => ({ id, type: "line", from, to });
const circle = (id: string, x: number, y: number, d: number) => ({ id, type: "circle", center: [x, y], radius: d / 2 });

/** A wheel (Ø40, 4 thick, on z = 2) that turns on a plate's pin. */
export async function wheelOnPlate(call: Call, ids: { plate: string; wheel: string; both: string }, title = "Ink turntable") {
  const pad = (item: string, itemTitle: string, title: string, elements: unknown[], length: number) => call("niulang.feature.add", { item, itemTitle, feature: { feature: "pad", title, sketch: { title, elements }, length } });
  await pad(ids.plate, "Ink plate", "Plate", [line("b", [-30, -30], [30, -30]), line("r", [30, -30], [30, 30]), line("t", [30, 30], [-30, 30]), line("l", [-30, 30], [-30, -30]), circle("hole1", 0, 0, 4)], 2);
  await pad(ids.wheel, "Ink wheel", "Wheel", [circle("rim", 0, 0, 40), circle("hole1", 0, 0, 4)], 4);
  await call("niulang.assembly.create", { title, id: ids.both, parts: [{ item: ids.plate }, { item: ids.wheel }] });
  const [p, w] = (await call("niulang.assembly.get", { item: ids.both })).instances.map((i: { id: string }) => i.id) as [string, string];
  await call("niulang.mate.add", { assembly: ids.both, mate: { mate: "concentric", title: "Pin", a: { instance: w, ref: "Wheel side hole1" }, b: { instance: p, ref: "Plate side hole1" } } });
  await call("niulang.mate.add", { assembly: ids.both, mate: { mate: "coincident", title: "On the plate", a: { instance: w, ref: "Wheel start face" }, b: { instance: p, ref: "Plate end face" } } });
  return w;
}

export const turned = (p: number[], deg: number): P3 => { const r = (deg * Math.PI) / 180; return [p[0]! * Math.cos(r) - p[1]! * Math.sin(r), p[0]! * Math.sin(r) + p[1]! * Math.cos(r), p[2]!]; };
export const off = (a: number[], b: number[]) => Math.hypot(...a.map((v, i) => v - b[i]!));

export function inkTools(page: Page, call: Call, item: string, wheel: string, win = page.locator("body")) {
  const hook = <T,>(f: (t: Hook, a: never) => T, a?: unknown) => page.evaluate(([src, x]) => (0, eval)(`(${src})`)((window as unknown as { niulangTest: Hook }).niulangTest, x), [f.toString(), a] as const) as Promise<T>;
  const spaces = async () => ((await call("kb.ink.list", {})).spaces as { space: string }[]).map((x) => x.space).filter((x) => x.startsWith(`view:${item}@`));
  const drive = win.getByTestId("drive-row");
  const me = {
    hook,
    marks: async () => (await Promise.all((await spaces()).map(async (space) => (await call("kb.ink.get", { space })).ink as Mark[]))).flat(),
    clear: async () => { for (const space of await spaces()) await call("kb.ink.remove", { space, ids: ((await call("kb.ink.get", { space })).ink as Mark[]).map((m) => m.id) }); },
    view: async () => {
      for (let i = 0; i < 2; i++) {
        await page.waitForTimeout(400);
        await hook((t) => t.setCamera({ position: [-10, -50, 110], target: [0, 0, 5], up: [0, 0, 1] }));
      }
    },
    at: async (p: number[]) => { const q = await hook((t, x) => t.project(x), p), box = (await win.getByTestId("viewer").boundingBox())!; return { x: box.x + q.x, y: box.y + q.y }; },
    angle: async () => { const q = (await hook((t, x) => t.pose(x), wheel))!.rotate; return (2 * Math.atan2(q[2]!, q[3]!) * 180) / Math.PI; },
    /** The slider, and the wheel drawn there; its angle about z. */
    turnTo: async (deg: number) => {
      // A low window folds the row behind its word.
      if (!(await drive.isVisible())) await win.getByRole("group", { name: "Rows to show" }).getByRole("button", { name: "Motion" }).click();
      if ((await drive.getByLabel("What to drive").inputValue()) !== `free:${wheel}:0`) await drive.getByLabel("What to drive").selectOption(`free:${wheel}:0`);
      await drive.getByTestId("drive-slider").fill(String(deg));
      await expect(drive.getByTestId("drive-value")).toHaveAttribute("data-value", String(deg));
      await expect.poll(async () => Math.abs(Math.abs(await me.angle()) - deg)).toBeLessThan(0.1);
      return me.angle();
    },
    draw: async (on: boolean) => {
      // On from the window's strip: the slider just moved has the keyboard, and D there is the slider's.
      if ((await page.locator(".uink[data-drawing=on]").count() > 0) !== on) await (on ? win.getByTestId("key-strip").getByRole("button", { name: "Ink", exact: true }).click() : page.keyboard.press("d"));
      await expect(page.locator(".uink[data-drawing=on]")).toHaveCount(on ? 1 : 0);
    },
    drag: async (from: number[], to: number[]) => {
      const a = await me.at(from), b = await me.at(to);
      await page.mouse.move(a.x, a.y);
      await page.mouse.down();
      await page.mouse.move(b.x, b.y, { steps: 8 });
      await page.mouse.up();
    },
    /** Pixels of the ink layer (draw mode off) near a point of the assembly. */
    inked: async (p: number[]) => page.evaluate(({ x, y }) => [...document.querySelectorAll<HTMLCanvasElement>("canvas.uink-passive")].some((el) => {
      const r = el.getBoundingClientRect(), k = el.width / (r.width || 1);
      const d = el.width ? el.getContext("2d")!.getImageData((x - r.left - 4) * k, (y - r.top - 4) * k, 8 * k, 8 * k).data : [];
      return d.some((v, i) => i % 4 === 3 && v > 40);
    }), await me.at(p)),
  };
  return me;
}

/** On the wheel's top, in its own places. */
export const OWN: [P3, P3] = [[-15, -4, 6], [-7, 4, 6]];
const MID: P3 = [-11, 0, 6];

/** Draw, recolour, erase, slider back, Undo, drag: the ink stays on the wheel, on screen and in the file. */
export async function editsWhileTurned(page: Page, t: ReturnType<typeof inkTools>) {
  const one = async (color: string, unlike?: string) => {
    await expect.poll(async () => (await t.marks()).map((m) => m.id !== unlike && m.strokes.map((s) => s.color)), { timeout: 15_000 }).toEqual([[color]]);
    return (await t.marks())[0]!;
  };
  /** The same place in the file, to the last digit. */
  const place = (m: Mark) => ({ points: m.world![0]!.points, stroke: m.strokes[0]!.points, lost: m.world![0]!.lost });
  await t.view();
  const angle = await t.turnTo(60);
  await t.draw(true);
  await t.drag(turned(OWN[0], angle), turned(OWN[1], angle));
  const drawn = await one("red");
  for (const [i, p] of [drawn.world![0]!.points[0]!, drawn.world![0]!.points.at(-1)!].entries()) expect(off(p, OWN[i]!)).toBeLessThan(0.4);
  await t.draw(false);
  await expect.poll(() => t.inked(turned(MID, angle))).toBe(true);
  expect(await t.inked(MID)).toBe(false);

  // Another colour while the wheel is turned.
  await t.draw(true);
  const bar = page.getByRole("toolbar", { name: "Ink" });
  await page.keyboard.press("v");
  const on = await t.at(turned(MID, angle));
  await page.mouse.click(on.x, on.y);
  await bar.getByRole("button", { name: /^Colour blue/ }).click();
  const blue = await one("blue");
  expect(place(blue)).toEqual(place(drawn));

  // Erased there; the slider goes back; then Undo.
  await page.keyboard.press("Delete");
  await expect.poll(async () => (await t.marks()).length, { timeout: 15_000 }).toBe(0);
  await t.draw(false);
  await t.turnTo(0);
  await t.draw(true);
  await bar.getByRole("button", { name: "Undo ink" }).click();
  expect(place(await one("blue"))).toEqual(place(drawn));
  await t.draw(false);
  await expect.poll(() => t.inked(MID)).toBe(true);

  // Dragged while turned: 6 mm along the wheel, and it is on the wheel there. Undo: where it was, with the slider elsewhere.
  const again = await t.turnTo(60);
  await t.draw(true);
  await page.keyboard.press("v");
  const to: P3 = [MID[0], MID[1] - 6, 6];
  const was = (await one("blue")).id;
  await t.drag(turned(MID, again), turned(to, again));
  const moved = await one("blue", was);
  for (const [i, p] of [moved.world![0]!.points[0]!, moved.world![0]!.points.at(-1)!].entries()) expect(off(p, [OWN[i]![0], OWN[i]![1] - 6, 6])).toBeLessThan(0.8); // the camera sees it a little nearer there
  await t.draw(false);
  await t.turnTo(20);
  await t.draw(true);
  await bar.getByRole("button", { name: "Undo ink" }).click();
  expect(place(await one("blue", moved.id))).toEqual(place(drawn));
  await bar.getByRole("button", { name: "Redo ink" }).click();
  await expect.poll(async () => (await t.marks()).map((m) => place(m)), { timeout: 15_000 }).toEqual([place(moved)]);
  await t.draw(false);
}
