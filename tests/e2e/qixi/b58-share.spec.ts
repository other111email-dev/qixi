/**
 * A file shared to Qixi from another app (Q0260), at a phone's size: what the installed web app's worker does with what Android
 * sends (a form, made here by a page), and the Android app's side by its address and its file input. No real phone.
 * Port: QIXI_E2E_PORT + 5. Run: QIXI_E2E_OWN=1 npx playwright test -c qixi/playwright.config.ts --workers=1 b58-share
 */
import { expect, type Page, test } from "@playwright/test";
import { type PhoneQixi, phoneQixi, shot } from "./phone-qixi.ts";

const PORT = Number(process.env.QIXI_E2E_PORT ?? 5208) + 5;
const PNG = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";
let q: PhoneQixi, mei = "";
test.describe.configure({ mode: "serial" });
test.beforeAll(async () => {
  test.setTimeout(120_000);
  q = await phoneQixi(PORT, "share");
});
test.afterAll(() => q?.stop());

const ready = (p: Page) => p.evaluate(async () => {
  for (let i = 0; i < 100; i++) {
    if ((await navigator.serviceWorker.getRegistration("/share/"))?.active?.state === "activated") return true;
    await new Promise((r) => setTimeout(r, 100));
  }
  return false;
});
/** As Android's share sheet does it: a form sent to the address in the manifest. */
const share = async (p: Page, files: { name: string; type: string }[], words: Record<string, string> = {}) => {
  expect(await ready(p)).toBe(true);
  // Android sends it from outside any page. The sign-in page itself sends no form (its policy), so not from there.
  await p.goto(`${q.base}/manifest.webmanifest`);
  await Promise.all([p.waitForURL((u) => u.pathname === "/", { waitUntil: "commit" }), p.evaluate(({ files, words, png }) => {
    const f = Object.assign(document.createElement("form"), { method: "POST", action: "/share/", enctype: "multipart/form-data" });
    for (const [k, v] of Object.entries(words)) f.append(Object.assign(document.createElement("input"), { type: "hidden", name: k, value: v }));
    const i = Object.assign(document.createElement("input"), { type: "file", name: "files", multiple: true }), t = new DataTransfer();
    for (const x of files) t.items.add(new File([Uint8Array.from(atob(png), (c) => c.charCodeAt(0))], x.name, { type: x.type }));
    i.files = t.files;
    f.append(i);
    document.body.append(f);
    f.submit();
  }, { files, words, png: PNG })]);
};
const asks = (p: Page) => p.getByTestId("shared-in");
const kept = (p: Page) => p.evaluate(async () => (await (await caches.open("qixi-share")).keys()).map((k) => new URL(k.url).pathname).sort());

test("before signing in it waits on the phone; after it, one question, and the picture is in the message, not sent", async ({ browser }) => {
  test.setTimeout(180_000);
  const p = await q.phone(browser);
  await p.goto(`${q.base}/`);
  await expect(p.getByRole("heading", { name: "Sign in to Qixi" })).toBeVisible();
  await share(p, [{ name: "board.png", type: "image/png" }]);
  await expect(p.getByText(/What you shared waits on this (device|phone)/)).toBeVisible();
  expect(await kept(p)).toEqual(["/share/file/0", "/share/kept"]);
  await shot(p, "share-sign-in");
  await q.signIn(p, q.link);
  await expect(asks(p)).toContainText("board.png");
  expect(new URL(p.url()).search).toBe("");
  await shot(p, "share-asks");
  await asks(p).getByRole("button", { name: "In the chat message" }).click();
  await expect(asks(p)).toHaveCount(0);
  await expect(p.locator(".chat-frame img, .phone-foot img").first()).toBeVisible();
  await expect(p.locator(".msg-user")).toHaveCount(0);
  await expect.poll(() => kept(p)).toEqual(["/share/who"]);
  await p.reload();
  await expect(p.locator(".phone-foot")).toBeVisible({ timeout: 60_000 });
  await expect(asks(p)).toHaveCount(0);

  // A file that the message doesn't take, and one left.
  await share(p, [{ name: "notes.csv", type: "text/csv" }]);
  await expect(asks(p)).toContainText("notes.csv", { timeout: 60_000 });
  await expect(asks(p).getByRole("button", { name: "In the chat message" })).toHaveCount(0);
  await asks(p).getByRole("button", { name: "Leave it" }).click();
  await expect.poll(() => kept(p)).toEqual(["/share/who"]);

  // Signed out: nothing waits for the next person.
  await share(p, [{ name: "mine.png", type: "image/png" }]);
  await expect(asks(p)).toContainText("mine.png", { timeout: 60_000 });
  await p.evaluate(async () => {
    const c = await caches.open("qixi-share"), k = (await (await c.match("/share/kept"))!.json()) as object;
    await c.put("/share/kept", Response.json({ ...k, for: "somebody-else" }));
  });
  await p.reload();
  await expect(p.locator(".phone-foot")).toBeVisible({ timeout: 60_000 });
  await expect.poll(() => kept(p)).toEqual(["/share/who"]);
  await expect(asks(p)).toHaveCount(0);
  mei = await q.invite(p, "Mei", "viewer");
  await p.context().close();
});

test("from the Android app: the question first, and a tap opens the input that the app answers", async ({ browser }) => {
  test.setTimeout(120_000);
  const p = await q.phone(browser);
  await q.signIn(p, mei);
  await p.goto(`${q.base}/?share=app&n=1&kind=image`);
  await expect(asks(p)).toContainText("one picture", { timeout: 60_000 });
  // The page loads itself again, as after a lost connection: what was shared isn't lost without a word.
  await p.reload();
  await expect(asks(p)).toContainText("one picture", { timeout: 60_000 });
  // Somebody who may only look: a message of her own, nothing else.
  await expect(asks(p).getByRole("button")).toHaveText(["In the chat message", "Leave it"]);
  const [chooser] = await Promise.all([p.waitForEvent("filechooser"), asks(p).getByRole("button", { name: "In the chat message" }).click()]);
  expect(await chooser.element().getAttribute("accept")).toBe("application/x-qixi-shared");
  await chooser.setFiles({ name: "photo.png", mimeType: "image/png", buffer: Buffer.from(PNG, "base64") });
  await expect(asks(p)).toHaveCount(0);
  await expect(p.locator(".chat-frame img, .phone-foot img").first()).toBeVisible();
  await p.reload();
  await expect(p.locator(".phone-foot")).toBeVisible({ timeout: 60_000 });
  await expect(asks(p)).toHaveCount(0);
  await p.goto(`${q.base}/?share=big`);
  await expect(p.getByRole("alertdialog", { name: "Shared to Qixi" })).toContainText("That was too much at once", { timeout: 60_000 });
  await p.context().close();
});
