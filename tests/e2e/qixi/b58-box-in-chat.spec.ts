/**
 * A 3D part from the same chat as a schematic (Q0210; Ben: "Can I do 3d thing in same chat since only one qixi app now"): the
 * AI finds the 3D tools, makes the box, and it stands in the 3D window, on a phone with nothing open and on a computer beside
 * a schematic. Google is a stand-in that asks for the tools as a model has to: find_tools, then call_tool.
 * Pictures with ZHINU_SHOTS=<folder>.
 */
import { type ChildProcess, spawn } from "node:child_process";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { type Browser, type BrowserContext, expect, type Page, test } from "@playwright/test";
import { connectSession } from "@zhinu/core";
import { type GeminiStub, REFUSALS, stubGemini } from "../../../packages/server/src/ai/gemini-stub.ts";
import { STUB_KEY } from "../../../packages/server/src/ai/stub.ts";
import { endServer } from "../end-server.ts";
import { e2eTmp } from "../run-tmp.ts";
import { ask } from "../ask.ts";

const PORT = Number(process.env.QIXI_E2E_PORT ?? 5208) + 26, BASE = `http://localhost:${PORT}`, SHOTS = process.env.ZHINU_SHOTS;
const ASK = "Make a small box, 60 by 40 by 20 mm, in 3D";
let server: ChildProcess | undefined, google: GeminiStub | undefined, link = "";

test.describe.configure({ mode: "serial" });
test.beforeAll(async () => {
  test.setTimeout(120_000);
  google = await stubGemini();
  const tmp = e2eTmp("box-in-chat-"), ws = join(tmp, "Qixi");
  mkdirSync(ws);
  server = spawn(process.execPath, ["apps/qixi/src/main.ts"], { cwd: join(import.meta.dirname, "../../.."), env: { ...process.env, ZHINU_KB: ws, ZHINU_CONFIG_DIR: join(tmp, "config"), ZHINU_FEATURES: "all", QIXI_PORT: String(PORT), QIXI_SIGN_IN: "1", QIXI_GEMINI_URL: google.url }, stdio: ["ignore", "pipe", "inherit"] });
  link = await new Promise<string>((ok, no) => {
    let said = "";
    server!.stdout!.on("data", (d) => {
      said += d;
      const m = /\/sign-in#([\w-]{43})/.exec(said);
      if (m) ok(`${BASE}/sign-in#${m[1]}`);
    });
    server!.on("exit", (c) => no(new Error(`the server ended (${c}): ${said}`)));
  });
});
test.afterAll(async () => {
  await endServer(server);
  google?.close();
});

type Calls = [name: string, args: unknown][];
/** What the stand-in answers, one after another: the tools of a step, or words. */
const script = (...steps: (Calls | string)[]) => {
  let n = 0;
  google!.say = () => {
    const s = steps[n++] ?? "Nothing more.";
    return { choices: [{ message: typeof s === "string" ? { role: "assistant", content: s } : { role: "assistant", content: null, tool_calls: s.map(([name, args], i) => ({ id: `s${Date.now()}_${n}_${i}`, type: "function", function: { name, arguments: JSON.stringify(args) } })) } }] };
  };
};
const box = (item: string): (Calls | string)[] => [
  [["find_tools", { names: ["niulang_pad"] }]],
  [["call_tool", { name: "niulang_pad", arguments: JSON.stringify({ cell: item, cellTitle: `Small ${item}`, rectangle: { width: 60, height: 40 }, length: 20 }) }]],
  "Your box is there: 60 by 40 by 20 mm.",
];
/** What the tools answered in the last conversation. */
const answers = () => (JSON.parse(google!.asked.filter((a) => a.path === "/chat/completions").at(-1)?.body ?? `{"messages":[]}`) as { messages: { role: string; content: string }[] }).messages.filter((m) => m.role === "tool").map((m) => m.content);

const measured = (what: string) => {
  const n = google!.asked.filter((a) => a.path === "/chat/completions").map((a) => a.body.length);
  console.log(`${what}: ${n.length} requests, letters: ${n.join(", ")}`);
  return n.length;
};

/** Signed in by the owner's link once; the second browser has the same sign-in. */
let signedIn: Awaited<ReturnType<BrowserContext["storageState"]>> | undefined;
async function enter(browser: Browser, phone: boolean): Promise<Page> {
  const context = await browser.newContext({ ...(signedIn ? { storageState: signedIn } : {}), ...(phone ? { viewport: { width: 360, height: 780 }, hasTouch: true, isMobile: true } : { viewport: { width: 1360, height: 900 } }) });
  const p = await context.newPage();
  p.setDefaultTimeout(20_000);
  if (signedIn) return (await p.goto(BASE), p);
  await p.goto(link);
  await p.getByRole("button", { name: /^Sign in/ }).click();
  await p.waitForURL((u) => !u.pathname.startsWith("/sign-in"));
  signedIn = await context.storageState();
  const cookie = (await context.cookies()).map((c) => `${c.name}=${c.value}`).join("; ");
  const Socket = class extends WebSocket { constructor(u: string) { super(u, { headers: { cookie, origin: BASE } } as never); } };
  const me = await connectSession(`ws://localhost:${PORT}/rpc`, { kind: "human", id: "x" }, Socket as never, 20_000);
  await me.call("ai.choose", { choice: "own:gemini" });
  await me.call("ai.own.set", { kind: "gemini", key: STUB_KEY });
  me.close();
  await p.reload();
  return p;
}
const shot = async (p: Page, name: string) => {
  if (!SHOTS) return;
  for (const colorScheme of ["light", "dark"] as const) {
    await p.emulateMedia({ colorScheme });
    await p.waitForTimeout(400);
    await p.screenshot({ path: `${SHOTS}/${name}-${colorScheme}.png` });
  }
};
const say = async (p: Page, text: string) => {
  const box = p.getByRole("textbox", { name: "Message" }).filter({ visible: true });
  await box.fill(ask(text));
  await p.getByRole("button", { name: "Send", exact: true }).filter({ visible: true }).click();
};
/** `from`: the corner the box begins at; make_box puts its middle at the origin. */
const made = async (p: Page, title: string, from: [number, number] = [-30, -20]) => {
  await expect.poll(() => answers().join("\n"), { timeout: 90_000 }).toMatch(/volume 48000\.000 mm³[\s\S]*Opened in the person's 3D window/);
  // On a phone the ☰ says (to a reader) which window is in front, and of what.
  const phone = (p.viewportSize()?.width ?? 0) < 600;
  if (phone) await expect(p.locator(".phone-windows")).toHaveAccessibleName(`Windows: 3D, ${title}`, { timeout: 60_000 });
  else await expect(p.getByTestId("cell-pill").first()).toContainText(title, { timeout: 60_000 });
  await expect(p.getByTestId("viewer").first()).not.toHaveAttribute("data-loaded", "0", { timeout: 60_000 });
  // The whole box is in the picture, also in one taller than wide.
  const outside = () => p.evaluate(([x0, y0]) => {
    const el = [...document.querySelectorAll<HTMLElement>('[data-testid="viewer"]')].find((x) => x.clientWidth)!;
    const t = (window as unknown as { niulangTest?: { project(q: number[]): { x: number; y: number } | undefined } }).niulangTest;
    if (!t) return ["no picture"];
    return [x0, x0 + 60].flatMap((x) => [y0, y0 + 40].flatMap((y) => [0, 20].map((z) => t.project([x, y, z])))).filter((q) => !q || q.x < 0 || q.y < 0 || q.x > el.clientWidth || q.y > el.clientHeight);
  }, from);
  await expect.poll(outside, { timeout: 20_000 }).toEqual([]);
};

test("on a phone, with nothing open: the first model's day is over, one tap goes on with the next, and the box is in front", async ({ browser }) => {
  test.setTimeout(240_000);
  const p = await enter(browser, true);
  await expect(p.getByRole("textbox", { name: "Message" }).filter({ visible: true })).toBeVisible({ timeout: 60_000 });
  google!.refuse = [{ ...REFUSALS.day, times: 99, for: (path, model) => path !== "/models" && model === "gemini-helium" }];
  await say(p, ASK);
  const on = p.getByRole("button", { name: "Go on with Gemini 4 Hydrogen" });
  await expect(on).toBeInViewport();
  await shot(p, "day-over-phone");
  script([["make_box", { name: "Small box", width: 60, depth: 40, height: 20 }]], "Your box is there: 60 by 40 by 20 mm.");
  google!.asked = [];
  await on.click();
  await made(p, "Small box");
  await expect(p.locator(".phone-conn")).toHaveClass(/conn-live/);
  await expect(p.getByText("Your box is there: 60 by 40 by 20 mm.")).toBeVisible();
  await expect(p.getByTestId("viewer").first()).toBeInViewport();
  expect(measured("make_box")).toBe(2);
  await shot(p, "box-phone");
  // Asked again in the Chat window, which fills the phone: the box comes in front of it, under a name of its own.
  await p.locator(".phone-windows").click();
  await p.locator(".phone-sheet").getByRole("button", { name: /^Chat\b/ }).click();
  await expect(p.locator(".phone-windows")).toHaveAccessibleName(/^Windows: Chat/);
  script([["make_box", { name: "Small box", width: 60, depth: 40, height: 20 }]], "Another box is there, Small box 2.");
  await say(p, ASK);
  await made(p, "Small box 2");
  await shot(p, "box-again-phone");
  await p.context().close();
});

test("on a computer, in the chat a schematic is open in: the box stands beside it", async ({ browser }) => {
  test.setTimeout(240_000);
  const p = await enter(browser, false);
  await expect(p.locator(".conn-live")).toBeVisible({ timeout: 60_000 });
  script([["create_cell", { name: "Small light" }]], "Here is an empty cell.");
  await say(p, "Start a cell called Small light");
  await expect(p.locator(".app")).toHaveAttribute("data-design", /small-light/, { timeout: 60_000 });
  google!.asked = [];
  script(...box("case"));
  await say(p, ASK);
  await made(p, "Small case", [0, 0]);
  await expect(p.locator(".app")).toHaveAttribute("data-design", /small-light/); // the schematic stays the page's cell
  await expect(p.locator(".chat .msg-ai").last()).toContainText("Your box is there");
  measured("find_tools, then niulang_pad");
  await shot(p, "box-computer");
});
