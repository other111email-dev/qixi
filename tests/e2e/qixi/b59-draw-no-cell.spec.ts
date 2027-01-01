/**
 * Draw with no cell open (Ben, 2026-12-31: "Alpha tester try draw and show chat but saying anything drawn disappears"): what is
 * drawn stays, also over a reload, in General, in Only me, over an empty Schematic, on a phone and on a computer, and for
 * somebody who may only look; nobody else sees it, and it gets into the message. Pictures with QIXI_SHOTS=<folder>.
 * Run: cd tests/e2e && QIXI_E2E_OWN=1 QIXI_E2E_PORT=5486 npx playwright test -c qixi/playwright.config.ts --workers=1 b59-draw-no-cell
 */
import { expect, type Page, test } from "@playwright/test";
import { goTo, pick } from "../phone-menus.ts";
import { type PhoneQixi, phoneQixi, shot as both } from "./phone-qixi.ts";
import { pageWidth } from "../page-width.ts";

const PORT = Number(process.env.QIXI_E2E_PORT ?? 5208) + 40;
const PHONE = { viewport: { width: 390, height: 780 } };
let q: PhoneQixi, owner: Page;
test.beforeAll(async ({ browser }) => {
  test.setTimeout(150_000);
  q = await phoneQixi(PORT, "draw-no-cell");
  owner = await q.phone(browser, PHONE);
  await q.signIn(owner, q.link);
});
test.afterAll(() => q?.stop());
// One phone goes through most of these: each starts with Draw off.
test.beforeEach(async () => {
  if (await draw(owner).getAttribute("aria-pressed").catch(() => null) === "true") await draw(owner).click();
});

/** Light again after its pictures: the dark page has another red. */
const shot = async (p: Page, name: string) => {
  await both(p, name);
  await p.emulateMedia({ colorScheme: "light" });
};
const draw = (p: Page) => p.locator("button.draw-toggle");
const tools = (p: Page) => p.getByRole("toolbar", { name: "Ink", exact: true });
const toast = (p: Page) => p.locator(".toast");
/** Red pixels on the ink layer: the drawing as it is seen, not as it is kept. */
const red = (p: Page) => p.evaluate(() => [...document.querySelectorAll<HTMLCanvasElement>(".uink canvas")].reduce((sum, c) => {
  if (!c.width || !c.height) return sum;
  const d = c.getContext("2d")!.getImageData(0, 0, c.width, c.height).data;
  let n = 0;
  for (let i = 0; i < d.length; i += 4) if (d[i + 3]! > 120 && d[i]! > 150 && d[i + 1]! < 110 && d[i + 2]! < 110) n++;
  return sum + n;
}, 0));
const seen = async (p: Page, yes = true) => {
  await p.waitForTimeout(700); // a refusal needs its time to come back
  await expect.poll(() => red(p)).toBeGreaterThan(yes ? 50 : -1);
  if (!yes) expect(await red(p)).toBe(0);
};
/** A stroke by finger, or by mouse on a computer. */
async function stroke(p: Page, at: { x: number; y: number }, touch = true) {
  const way = Array.from({ length: 9 }, (_, i) => ({ x: at.x + i * 10, y: at.y + (i % 2) * 14 }));
  if (!touch) {
    await p.mouse.move(way[0]!.x, way[0]!.y);
    await p.mouse.down();
    for (const w of way) await p.mouse.move(w.x, w.y);
    return p.mouse.up();
  }
  const f = await p.context().newCDPSession(p);
  await f.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [way[0]!] });
  for (const w of way) await f.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [w] });
  await f.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
}
const drawOn = async (p: Page) => {
  if (await draw(p).getAttribute("aria-pressed") !== "true") await draw(p).click();
  await expect(tools(p)).toBeVisible();
};
const clear = async (p: Page) => {
  await drawOn(p);
  const b = p.getByRole("button", { name: /^Clear/ }).filter({ visible: true });
  if (!(await b.isVisible())) await tools(p).locator(".ink-more-button").click();
  await b.click();
  await expect.poll(() => red(p)).toBe(0);
  await draw(p).click();
};
const again = async (p: Page) => {
  await p.reload();
  await expect(p.locator(".phone-foot, .bar").first()).toBeVisible({ timeout: 60_000 });
};

test("a phone, General open, no cell: the stroke stays, over a reload too, nobody else sees it, and it gets into the message", async ({ browser }) => {
  test.setTimeout(180_000);
  const mei = await q.phone(browser, PHONE);
  await q.signIn(mei, await q.invite(owner, "Mei", "editor"));
  for (const p of [owner, mei]) {
    await goTo(p, "Chat");
    await pick(p, "Which chat", "General");
  }
  await drawOn(owner);
  await stroke(owner, { x: 120, y: 330 });
  await owner.waitForTimeout(700);
  await shot(owner, "general");
  await seen(owner);
  await expect(toast(owner)).toHaveCount(0);
  await draw(owner).click();
  await seen(owner);
  await seen(mei, false);
  await again(owner);
  // The page comes back with its window; the drawing is the chat's.
  await goTo(owner, "Chat");
  await pick(owner, "Which chat", "General");
  await shot(owner, "general-reloaded");
  await seen(owner);
  await drawOn(owner);
  await tools(owner).locator(".ink-more-button").click();
  await owner.getByRole("button", { name: /^Show the chat/ }).click();
  await expect(owner.locator(".chat-attach img").filter({ visible: true }).first()).toBeVisible();
  await shot(owner, "shown");
  // A tap takes it out again, Draw still on.
  await owner.locator(".chat-attach button").filter({ visible: true }).first().tap({ force: true });
  await expect(owner.locator(".chat-attach img").filter({ visible: true })).toHaveCount(0);
  await mei.context().close();
  if (await draw(owner).getAttribute("aria-pressed") === "true") await draw(owner).click();
  await clear(owner);
});

test("a phone, no cell: over the empty Schematic and over Only me", async () => {
  test.setTimeout(120_000);
  await goTo(owner, "Schematic");
  await expect(owner.getByText("No cell is open.").first()).toBeVisible();
  await drawOn(owner);
  await stroke(owner, { x: 120, y: 330 });
  await seen(owner);
  await expect(toast(owner)).toHaveCount(0);
  await clear(owner);
  await goTo(owner, "Chat");
  await pick(owner, "Which chat", /^(Only me|Your own chat)/);
  await drawOn(owner);
  await stroke(owner, { x: 120, y: 330 });
  await seen(owner);
  await expect(toast(owner)).toHaveCount(0);
  await expect(owner.getByRole("button", { name: "Add to chat" })).toBeVisible();
  await owner.getByRole("button", { name: "Add to chat" }).click();
  await expect(owner.locator(".chat-attach img").filter({ visible: true }).first()).toBeVisible();
});

test("a phone: the colour stays round beside a shape's name, and a note under a message in a room shows all its lines", async () => {
  await goTo(owner, "Chat");
  await pick(owner, "Which chat", "General");
  await drawOn(owner);
  const more = tools(owner).locator(".ink-more-button");
  await more.click();
  await owner.getByRole("group", { name: "Colours, shapes and more" }).getByRole("button", { name: /^Shapes/ }).click();
  await owner.getByRole("menuitemradio", { name: "Rectangle" }).click();
  await expect(more).toContainText("Box");
  const dot = (await more.locator("span").boundingBox())!;
  expect([Math.round(dot.width), Math.round(dot.height)]).toEqual([18, 18]);
  // The words are made up, the page's styles are what is looked at.
  const note = await owner.locator(".chat-list").filter({ visible: true }).first().evaluate((l) => {
    const m = l.appendChild(Object.assign(document.createElement("div"), { className: "room-msg mine", innerHTML: '<div class="msg-user">hello</div><div class="muted room-note">The newest messages here went to OpenAI, through Codex on Ben\'s computer.</div>' }));
    const n = m.querySelector<HTMLElement>(".room-note")!;
    return { all: n.scrollHeight, seen: n.clientHeight };
  });
  expect(note.seen).toBeGreaterThanOrEqual(note.all);
  await shot(owner, "small");
  await draw(owner).click();
});

test("a computer, no cell: a stroke over the empty Schematic stays", async ({ browser }) => {
  test.setTimeout(120_000);
  const p = await (await browser.newContext({ viewport: { width: 1360, height: 850 } })).newPage();
  await p.goto(await q.invite(owner, "Li", "editor"));
  await p.getByRole("button", { name: /^Sign in/ }).click();
  await expect(p.locator(".conn-live")).toBeVisible({ timeout: 60_000 });
  await drawOn(p);
  await stroke(p, { x: 640, y: 560 }, false);
  await seen(p);
  await expect(toast(p)).toHaveCount(0);
  await p.keyboard.press("Escape");
  await seen(p);
  await again(p);
  await seen(p);
  await p.context().close();
});

test("somebody who may only look is told before drawing where it stays, and it stays", async ({ browser }) => {
  test.setTimeout(120_000);
  const p = await q.phone(browser, PHONE);
  await q.signIn(p, await q.invite(owner, "Vera", "viewer"));
  await goTo(p, "Chat");
  await pick(p, "Which chat", "General");
  await drawOn(p);
  await expect(p.getByText("You can look here, not change things: what you draw stays on this page, and only you see it.")).toBeVisible();
  await shot(p, "viewer");
  await stroke(p, { x: 120, y: 330 });
  await seen(p);
  await expect(toast(p)).toHaveCount(0);
  await draw(p).click();
  await seen(p);
  await again(p);
  await goTo(p, "Chat");
  await pick(p, "Which chat", "General");
  await seen(p);
  await p.context().close();
});

test("a cell open and its saving refused: the stroke stays, with why; Try again saves it", async ({ browser }) => {
  test.setTimeout(120_000);
  const api = await q.session(owner);
  await api.call("examples.add", { id: "blink" });
  api.close();
  const p = await (await browser.newContext({ viewport: { width: 1360, height: 850 } })).newPage();
  let refuse = true;
  await p.routeWebSocket(/\/rpc/, (ws) => {
    const server = ws.connectToServer();
    ws.onMessage((m) => {
      const j = JSON.parse(String(m)) as { id?: number; method?: string };
      if (refuse && j.method === "dispatch") ws.send(JSON.stringify({ id: j.id, error: { message: "The disk is full." } }));
      else server.send(m);
    });
  });
  await p.goto(await q.invite(owner, "Wen", "editor"));
  await p.getByRole("button", { name: /^Sign in/ }).click();
  await expect(p.locator(".conn-live")).toBeVisible({ timeout: 60_000 });
  await p.goto(`${q.base}/?design=my%2Fblink`);
  await expect(p.locator(".schematic canvas.viewer").first()).toHaveAttribute("data-view", /scale/, { timeout: 60_000 });
  await drawOn(p);
  const sheet = (await p.locator(".schematic canvas.viewer").first().boundingBox())!;
  const at = { x: sheet.x + sheet.width / 2, y: sheet.y + sheet.height - 160 };
  const before = await red(p);
  await stroke(p, at, false);
  const says = p.locator(".ink-note");
  await expect(says).toContainText("1 drawing isn't saved. The disk is full. It stays here, and only you see it.");
  await expect.poll(() => red(p)).toBeGreaterThan(before + 50);
  await shot(p, "refused");
  await p.keyboard.press("Escape");
  await expect.poll(() => red(p)).toBeGreaterThan(50); // the sheet draws its own ink, and doesn't know this one
  refuse = false;
  await says.getByRole("button", { name: "Try again" }).click();
  await expect(says).toHaveCount(0);
  await expect.poll(() => red(p)).toBe(0); // the sheet's own now
  await p.context().close();
});

// ---- The tree under Draw, a cell with only 3D, a room's box, the page's edges (later the same day) --------------------

/** There, and in this person's Workspace. */
const addExamples = async (p = owner) => {
  const api = await q.session(p);
  for (const id of ["blink", "box-with-pins"]) await api.call("examples.add", { id }).catch(() => undefined); // there already
  await api.call("prefs.set", { prefs: { workspace: { cells: ["my/blink", "my/box-with-pins"] } } });
  api.close();
};
const where = async (p: Page) => ({ wide: await pageWidth(p), ...(await p.evaluate(() => ({ x: scrollX, left: visualViewport!.offsetLeft, scale: visualViewport!.scale, page: innerWidth }))) });
/** What sticks out of the page at either side though nothing cuts it off there. */
const outside = (p: Page) => p.evaluate(() => [...document.querySelectorAll<HTMLElement>(".phone-tools *, .phone-foot .chat-input *, .phone-talk *, .ink-note, .bar *")].filter((e) => {
  const r = e.getBoundingClientRect();
  return r.width > 0 && e.checkVisibility({ visibilityProperty: true }) && !e.closest(".ink-more") && (r.left < -0.5 || r.right > innerWidth + 0.5);
}).map((e) => `${e.tagName}.${e.className}`));
/** The middle of each is what a finger there hits: nothing lies over it. */
const free = (p: Page, sel: string) => p.evaluate((s) => [...document.querySelectorAll<HTMLElement>(s)].filter((e) => e.checkVisibility({ visibilityProperty: true })).every((e) => {
  const r = e.getBoundingClientRect(), canvas = [...document.querySelectorAll<HTMLElement>(".ink-surface")];
  for (const c of canvas) c.style.pointerEvents = "none";
  const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
  for (const c of canvas) c.style.pointerEvents = "";
  return !!hit && (e === hit || e.contains(hit));
}), sel);

test("a phone, Draw on: a tap on a cell in the tree opens it and draws nothing, a drag over the tree draws", async () => {
  test.setTimeout(120_000);
  await addExamples();
  await again(owner);
  await goTo(owner, "Workspace and files");
  const row = owner.locator(".phone-files").getByRole("treeitem", { name: /^Blink(,|$)/ }).first();
  await expect(row).toBeVisible();
  await drawOn(owner);
  await shot(owner, "tree");
  const at = (await owner.locator(".phone-files").boundingBox())!;
  await stroke(owner, { x: at.x + 60, y: at.y + at.height * 0.6 });
  await seen(owner);
  await tools(owner).getByRole("button", { name: "Undo ink" }).click();
  await expect.poll(() => red(owner)).toBe(0);
  await row.tap({ force: true });
  await expect(owner).toHaveURL(/blink/);
  expect(await red(owner)).toBe(0);
  await expect(toast(owner)).toHaveCount(0);
  await draw(owner).click();
});

test("a computer, Draw on: a click on a cell in the tree opens it", async ({ browser }) => {
  test.setTimeout(120_000);
  const p = await (await browser.newContext({ viewport: { width: 1360, height: 850 } })).newPage();
  await p.goto(await q.invite(owner, "Nia", "editor"));
  await p.getByRole("button", { name: /^Sign in/ }).click();
  await expect(p.locator(".conn-live")).toBeVisible({ timeout: 60_000 });
  await addExamples(p);
  await again(p);
  const row = p.locator(".files-window").getByRole("treeitem", { name: /^Blink(,|$)/ }).first();
  await expect(row).toBeVisible();
  await drawOn(p);
  await row.click({ force: true });
  await expect(p).toHaveURL(/blink/);
  expect(await red(p)).toBe(0);
  await p.context().close();
});

for (const phone of [true, false]) test(`${phone ? "a phone" : "a computer"}, a cell with only a 3D model: a stroke stays over the ${phone ? "tree, the chat and the " : ""}empty Schematic`, async ({ browser }) => {
  test.setTimeout(150_000);
  await addExamples();
  const p = phone ? owner : await (await browser.newContext({ viewport: { width: 1360, height: 850 } })).newPage();
  if (!phone) {
    await p.goto(await q.invite(owner, "Ola", "editor"));
    await p.getByRole("button", { name: /^Sign in/ }).click();
    await expect(p.locator(".conn-live")).toBeVisible({ timeout: 60_000 });
  }
  await p.goto(`${q.base}/?design=my%2Fbox-with-pins`);
  await expect(p.locator(phone ? ".phone-foot" : ".conn-live")).toBeVisible({ timeout: 60_000 });
  // Such a cell opens in its 3D.
  if (phone) await expect(p.getByRole("button", { name: /^Windows: 3D/ })).toBeVisible({ timeout: 60_000 });
  if (phone) for (const name of ["Chat", "Workspace and files", "Schematic"]) {
    await goTo(p, name);
    await drawOn(p);
    await stroke(p, { x: 120, y: 330 });
    await seen(p);
    await expect(toast(p)).toHaveCount(0);
    await expect(p.locator(".ink-note")).toHaveCount(0); // nothing was refused
    await clear(p);
  }
  else {
    await p.getByText("This cell has no schematic.").first().waitFor();
    const at = (await p.getByText("This cell has no schematic.").first().boundingBox())!;
    await drawOn(p);
    await stroke(p, { x: at.x + 20, y: at.y + 90 }, false);
    await seen(p);
    await expect(toast(p)).toHaveCount(0);
    await expect(p.locator(".ink-note")).toHaveCount(0);
    await p.context().close();
  }
});

test("Add to chat with a room open: the picture and where it was drawn wait in the room's box, unsent", async ({ browser }) => {
  test.setTimeout(150_000);
  const mei = await q.phone(browser, PHONE);
  await q.signIn(mei, await q.invite(owner, "Kim", "editor"));
  await mei.setViewportSize({ width: 360, height: 740 });
  await goTo(mei, "Chat");
  await pick(mei, "Which chat", "General");
  for (const name of ["Chat", "Schematic"]) {
    await goTo(mei, name);
    await drawOn(mei);
    await stroke(mei, { x: 120, y: 200 });
    await seen(mei);
    const b = mei.getByRole("button", { name: "Add to chat" });
    await expect(b).toBeVisible();
    expect(await free(mei, ".ink-to-chat")).toBe(true);
    await shot(mei, `add-${name.toLowerCase()}`);
    await b.click();
    await expect(mei.locator(".room-att img").filter({ visible: true })).toHaveCount(name === "Chat" ? 1 : 2);
    await expect(mei.getByRole("textbox", { name: "Message" }).filter({ visible: true })).toHaveValue(/Drawn on /);
    await shot(mei, `added-${name.toLowerCase()}`);
    await draw(mei).click();
  }
  const api = await q.session(owner), { messages } = await api.call("rooms.read", { room: "general", limit: 5, seen: false });
  api.close();
  expect(messages).toHaveLength(0);
  await mei.context().close();
});

test("a phone, a 3D window: its own words on ink and Add to chat don't cover each other, with the talk open too", async ({ browser }) => {
  test.setTimeout(150_000);
  await addExamples();
  const p = await q.phone(browser, PHONE);
  await q.signIn(p, await q.invite(owner, "Pat", "editor"));
  await p.setViewportSize({ width: 360, height: 740 });
  const api = await q.session(owner);
  for (let i = 0; i < 4; i++) await api.call("rooms.write", { room: "general", text: `A longer message, number ${i}, so the talk has something to show over the window.` });
  api.close();
  await p.goto(`${q.base}/?design=my%2Fbox-with-pins`);
  await expect(p.getByRole("button", { name: /^Windows: 3D/ })).toBeVisible({ timeout: 60_000 }); // it goes there by itself
  await goTo(p, "Chat");
  await pick(p, "Which chat", "General");
  await goTo(p, "3D");
  await expect(p.locator("canvas").filter({ visible: true }).first()).toBeVisible({ timeout: 60_000 });
  await p.waitForTimeout(3000);
  await drawOn(p);
  const at = (await p.locator(".dock").boundingBox())!;
  await stroke(p, { x: 140, y: at.y + at.height * 0.3 });
  await expect(p.locator(".nl-ink-read")).toBeVisible();
  await expect(p.getByRole("button", { name: "Add to chat" })).toBeVisible();
  await shot(p, "three-d");
  expect(await free(p, ".ink-to-chat, .nl-ink-read .chip")).toBe(true);
  await p.context().close();
});

// ---- What a second reader found (2026-12-31) -------------------------------------------------------------------------

/** The strokes a cell has, for everyone. */
const inkOf = async (id: string) => {
  const api = await q.session(owner);
  await api.call("cell.open", { id });
  const { project } = (await api.call("state.get", {}))!;
  api.close();
  return Object.values(project.overlays).flatMap((o) => o.ink?.strokes ?? []);
};

test("drawn with no cell, cleared with a cell open, and undone: still only this person's", async ({ browser }) => {
  test.setTimeout(150_000);
  const p = await q.phone(browser, PHONE);
  await q.signIn(p, await q.invite(owner, "Una", "editor"));
  await addExamples(p);
  await again(p);
  await goTo(p, "Chat");
  await pick(p, "Which chat", "General");
  await drawOn(p);
  await stroke(p, { x: 120, y: 330 });
  await seen(p);
  await draw(p).click();
  const had = (await inkOf("my/blink")).length;
  await goTo(p, "Workspace and files");
  await p.locator(".phone-files").getByRole("treeitem", { name: /^Blink(,|$)/ }).first().tap();
  await expect(p).toHaveURL(/blink/);
  await goTo(p, "Chat");
  await pick(p, "Which chat", "General");
  await seen(p);
  await drawOn(p);
  await tools(p).locator(".ink-more-button").click();
  await p.getByRole("button", { name: /^Clear/ }).filter({ visible: true }).click();
  await expect.poll(() => red(p)).toBe(0);
  if (await p.locator(".ink-more").isVisible()) await tools(p).locator(".ink-more-button").click();
  await tools(p).getByRole("button", { name: "Undo ink" }).click();
  await seen(p);
  expect(await inkOf("my/blink")).toHaveLength(had);
  await p.context().close();
});

test("saved, but the answer was lost: nothing says it isn't saved, and there is one of it", async ({ browser }) => {
  test.setTimeout(120_000);
  await addExamples();
  const p = await (await browser.newContext({ viewport: { width: 1360, height: 850 } })).newPage(), asked = new Set<number>();
  await p.routeWebSocket(/\/rpc/, (ws) => {
    const server = ws.connectToServer();
    ws.onMessage((m) => {
      const j = JSON.parse(String(m)) as { id: number; method?: string };
      if (j.method === "dispatch" && String(m).includes("overlay.add")) asked.add(j.id);
      server.send(m);
    });
    server.onMessage((m) => {
      const j = JSON.parse(String(m)) as { id?: number };
      ws.send(j.id !== undefined && asked.has(j.id) ? JSON.stringify({ id: j.id, error: { message: "Connection closed" } }) : m);
    });
  });
  await p.goto(await q.invite(owner, "Lou", "editor"));
  await p.getByRole("button", { name: /^Sign in/ }).click();
  await expect(p.locator(".conn-live")).toBeVisible({ timeout: 60_000 });
  const had = (await inkOf("my/blink")).length;
  await p.goto(`${q.base}/?design=my%2Fblink`);
  await expect(p.locator(".schematic canvas.viewer").first()).toHaveAttribute("data-view", /scale/, { timeout: 60_000 });
  await drawOn(p);
  const sheet = (await p.locator(".schematic canvas.viewer").first().boundingBox())!;
  await stroke(p, { x: sheet.x + sheet.width / 2, y: sheet.y + sheet.height - 160 }, false);
  await expect.poll(async () => (await inkOf("my/blink")).length).toBe(had + 1);
  await p.waitForTimeout(700);
  await expect(p.locator(".ink-note")).toHaveCount(0);
  expect(asked.size).toBe(1);
  await p.context().close();
});

test("who may only look clears their own drawing where others' ink shows: theirs goes, the others' stays", async ({ browser }) => {
  test.setTimeout(120_000);
  await addExamples();
  const api = await q.session(owner);
  await api.call("cell.open", { id: "my/blink" });
  const { project } = (await api.call("state.get", {}))!, r1 = Object.values(project.sheets).flatMap((x) => Object.values(x.symbols)).find((x) => x.fields["Reference"] === "R1")!.at, root = `/${project.sheets[project.rootFile]!.uuid}`;
  await api.call("dispatch", { commands: [
    ...Object.values(project.overlays).filter((o) => o.ink).map((o) => ({ type: "overlay.remove", args: { uuid: o.uuid } })),
    { type: "overlay.add", args: { kind: "ink", anchor: { type: "region", a: { x: r1.x - 10, y: r1.y - 30 }, b: { x: r1.x + 10, y: r1.y - 20 }, path: root }, lifetime: "persisted", group: "ink", ink: { space: { type: "sheet", path: root }, strokes: [{ id: "others", points: [{ x: r1.x - 10, y: r1.y - 30 }, { x: r1.x + 10, y: r1.y - 20 }], width: 1, color: "blue", tool: "pen" }] } } },
  ] as never, why: "ink" });
  const p = await (await browser.newContext({ viewport: { width: 1360, height: 850 } })).newPage();
  await p.goto(await q.invite(owner, "Vic", "viewer"));
  await p.getByRole("button", { name: /^Sign in/ }).click();
  await expect(p.locator(".conn-live")).toBeVisible({ timeout: 60_000 });
  await p.goto(`${q.base}/?design=my%2Fblink`);
  await expect(p.locator(".schematic canvas.viewer").first()).toHaveAttribute("data-view", /scale/, { timeout: 60_000 });
  await drawOn(p);
  const none = await red(p), sheet = (await p.locator(".schematic canvas.viewer").first().boundingBox())!;
  await stroke(p, { x: sheet.x + sheet.width / 2, y: sheet.y + sheet.height - 160 }, false);
  await expect.poll(() => red(p)).toBeGreaterThan(none + 50);
  await tools(p).getByRole("button", { name: /^Clear/ }).click();
  await p.waitForTimeout(700);
  await shot(p, "viewer-cleared");
  expect(await red(p)).toBe(none);
  await expect(toast(p)).toContainText("Others' drawings stay");
  await tools(p).getByRole("button", { name: "Undo ink" }).click();
  await expect.poll(() => red(p)).toBeGreaterThan(none + 50);
  expect((await inkOf("my/blink")).map((s) => s.id)).toEqual(["others"]);
  await api.call("dispatch", { commands: [{ type: "overlay.clear", args: { group: "ink" } }] as never, why: "ink" });
  api.close();
  await p.context().close();
});

for (const width of [360, 369, 390]) test(`at ${width} px the page stays at its left edge, drawing with a shape and typing`, async () => {
  test.setTimeout(120_000);
  await owner.setViewportSize({ width, height: 780 });
  await goTo(owner, "Chat");
  await pick(owner, "Which chat", "General");
  await drawOn(owner);
  await tools(owner).locator(".ink-more-button").click();
  await owner.getByRole("group", { name: "Colours, shapes and more" }).getByRole("button", { name: /^(Shapes|Rectangle)/ }).click();
  await owner.getByRole("menuitemradio", { name: "Rectangle" }).click();
  await shot(owner, `edge-${width}`);
  expect(await outside(owner)).toEqual([]);
  expect(await where(owner)).toEqual({ x: 0, left: 0, scale: 1, wide: width, page: width });
  // Nor does anything in the row lie over its neighbour, and two fingers on the ink don't zoom the page.
  expect(await tools(owner).evaluate((t) => [...t.children].filter((c) => !c.matches(".ink-more")).every((c, i, all) => c.scrollWidth <= c.clientWidth + 1 && (!i || c.getBoundingClientRect().left >= all[i - 1]!.getBoundingClientRect().right)))).toBe(true);
  const undo = (await tools(owner).getByRole("button", { name: "Undo ink" }).boundingBox())!;
  expect(undo.x + undo.width).toBeLessThanOrEqual((await draw(owner).boundingBox())!.x);
  expect(await owner.locator(".ink-surface").first().evaluate((e) => getComputedStyle(e).touchAction)).toBe("none");
  // Whatever asks the page to go sideways (a field coming into view, a finger beside the ink): it is back at once.
  const wide = await owner.evaluate(async () => {
    const e = document.body.appendChild(Object.assign(document.createElement("div"), { style: "position:absolute;left:0;top:0;width:200vw;height:4px" }));
    scrollTo(26, 0);
    document.body.scrollLeft = 26;
    await new Promise((r) => setTimeout(r, 200));
    const at = [scrollX, document.body.scrollLeft, innerWidth];
    e.remove();
    return at;
  });
  expect(wide).toEqual([0, 0, width]);
  await draw(owner).click();
});
