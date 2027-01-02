/**
 * The Android app (Q0180, step 2; apps/android) in an emulated phone, over a throwaway Qixi server as a phone reaches one
 * (qixi/behind-proxy.ts) and a made-up Google. For .github/workflows/android.yml, which starts the phone: it needs `adb`,
 * port 53, and the certificate that the workflow made and the phone trusts.
 *
 *   node tests/e2e/android/app.ts <certificate folder> <folder for pictures>
 *
 * The phone's screen is read as a screen reader reads it (uiautomator); what the page itself sees, through the web view's
 * own debugging, which Android opens on such test phones only. No real phone, no real Google.
 */
import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createServer, type IncomingMessage, request as ask, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { request } from "node:https";
import { join } from "node:path";
import { GITHUB_APP, GOOGLE_APP, standInServices } from "../../../packages/server/src/access/stand-in-services.ts";
import { selfSignedCert } from "../../../packages/server/src/lan.ts";
import { behindProxy } from "../qixi/behind-proxy.ts";
import { e2eTmp, runTmp } from "../run-tmp.ts";
import { onlyTestNames } from "./names.ts";

const [certs, shots] = process.argv.slice(2) as [string, string];
const APP = "app.qixi.mobile", PORT = 7443;
mkdirSync(shots, { recursive: true });
runTmp();

const adb = (...a: string[]) => execFileSync("adb", a, { encoding: "utf8", maxBuffer: 1 << 26, timeout: 60_000, stdio: ["ignore", "pipe", "pipe"] });
/** One command for the phone's shell, as written. */
const sh = (command: string) => adb("shell", command);
const quote = (s: string) => `'${s.replace(/'/g, `'\\''`)}'`;
const sleep = (ms: number) => new Promise((ok) => setTimeout(ok, ms));
async function until<T>(what: string, look: () => T | Promise<T>, ms = 60_000): Promise<NonNullable<T>> {
  let last: unknown;
  for (const end = Date.now() + ms; Date.now() < end; await sleep(500)) {
    try {
      const r = await look();
      if (r) return r;
    } catch (e) {
      last = e;
    }
  }
  throw new Error(`Never: ${what}${last ? ` (${(last as Error).message.slice(0, 300)})` : ""}`);
}
const same = (what: string, is: unknown, want: unknown) => {
  if (JSON.stringify(is) !== JSON.stringify(want)) throw new Error(`${what}: ${JSON.stringify(is)}, not ${JSON.stringify(want)}`);
};

// ---- the screen ----

interface Node { text: string; kind: string; app: string; box: [number, number, number, number] }
function screen(): Node[] {
  // The tool itself ends now and then without having read anything: three tries, and never what an earlier look left there.
  for (let i = 1; ; i++) {
    try {
      sh("rm -f /sdcard/ui.xml; uiautomator dump /sdcard/ui.xml && test -s /sdcard/ui.xml");
      break;
    } catch (e) {
      const { status, signal, stdout, stderr } = e as { status?: number; signal?: string; stdout?: string; stderr?: string };
      const why = `uiautomator: ${signal ?? status} ${stdout ?? ""}${stderr ?? ""}`.trim();
      if (i === 3) throw new Error(why);
      console.log(`      again: ${why}`);
    }
  }
  const plain = (s: string) => s.replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n))).replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&");
  return [...sh("cat /sdcard/ui.xml").matchAll(/<node ([^>]*)>/g)].map(([, all]) => {
    const get = (k: string) => plain(new RegExp(`(?:^| )${k}="([^"]*)"`).exec(all!)?.[1] ?? "");
    const box = [...get("bounds").matchAll(/\d+/g)].map(Number) as Node["box"];
    return { text: [get("text"), get("content-desc"), get("hint")].filter(Boolean).join(" | "), kind: get("class"), app: get("package"), box };
  });
}
const find = (words: RegExp, kind = /./) => screen().filter((n) => words.test(n.text) && kind.test(n.kind) && n.box[2] > n.box[0] && n.box[3] > n.box[1]).at(-1);
const see = (words: RegExp, kind?: RegExp, ms?: number) => until(`${words} on the screen`, () => find(words, kind), ms);
async function tap(words: RegExp, kind?: RegExp): Promise<void> {
  const { box: [l, t, r, b] } = await see(words, kind);
  sh(`input tap ${Math.round((l + r) / 2)} ${Math.round((t + b) / 2)}`);
}
/** Into the field that has the cursor, instead of what is there. A slow phone may lose a letter, and a link with one missing is a dead link: read again. */
async function type(text: string, has: () => Promise<string> | string = () => find(/./, /EditText/)?.text ?? ""): Promise<void> {
  const is = text.replace(/%s/g, " ");
  let now = "";
  for (let i = 0; i < 3; i++) {
    sh("input keycombination 113 29"); // Ctrl+A
    sh(`input text ${quote(text)}`);
    for (let k = 0; k < 6; k++, await sleep(500)) if ((now = await has()).includes(is)) return;
    console.log(`      typed again: the field had ${now.length} letters, not ${is.length}`);
  }
}
const typed = () => page<string>(`document.activeElement.value ?? ""`);
const front = () => /mCurrentFocus=.*? ([\w.]+)\/|mCurrentFocus=.*? ([\w.]+)}/.exec(sh("dumpsys window"))?.slice(1).find(Boolean) ?? "";
const key = (name: string) => sh(`input keyevent KEYCODE_${name}`);
let n = 0;
function shot(name: string): void {
  writeFileSync(join(shots, `${String(++n).padStart(2, "0")}-${name}.png`), execFileSync("adb", ["exec-out", "screencap", "-p"], { maxBuffer: 1 << 26, timeout: 60_000 }));
}

// ---- the page ----

/** One command to the web view's own debugging. */
async function tell<R>(method: string, params: object): Promise<R> {
  const pid = sh(`pidof ${APP}`).trim();
  adb("forward", "tcp:9333", `localabstract:webview_devtools_remote_${pid}`);
  const all = (await (await fetch("http://127.0.0.1:9333/json", { signal: AbortSignal.timeout(10_000) })).json()) as { type: string; webSocketDebuggerUrl: string }[];
  const ws = new WebSocket(all.find((p) => p.type === "page")!.webSocketDebuggerUrl);
  try {
    await new Promise((ok, no) => ((ws.onopen = ok), (ws.onerror = () => no(new Error("no debugging"))), setTimeout(() => no(new Error("the page's debugging didn't open")), 10_000)));
    return await new Promise<R>((ok, no) => {
      const late = setTimeout(() => no(new Error(`the page didn't answer: ${method} ${JSON.stringify(params)}`)), 30_000);
      ws.onmessage = (m) => {
        const r = JSON.parse(String(m.data)) as { id: number; result?: R; error?: { message: string } };
        if (r.id !== 1) return;
        clearTimeout(late);
        if (r.result) ok(r.result);
        else no(new Error(`${method}: ${r.error?.message}`));
      };
      ws.send(JSON.stringify({ id: 1, method, params }));
    });
  } finally {
    ws.close();
  }
}
/** Something asked of the page in the app's window; `touched`: as if a finger had just touched it. */
async function page<T>(code: string, touched = true): Promise<T> {
  const r = await tell<{ result: { value: T }; exceptionDetails?: unknown }>("Runtime.evaluate", { expression: code, awaitPromise: true, returnByValue: true, userGesture: touched });
  if (r.exceptionDetails) throw new Error(`${code}: ${JSON.stringify(r).slice(0, 400)}`);
  return r.result.value;
}
/**
 * On Qixi's page: words that are there, and a finger on one of its buttons or fields. Asked of the page, as what Android
 * reads out of a web view at once is now and then without some of its buttons; the finger is a real one on the screen.
 */
const onPage = (words: RegExp) => until(`${words} on the page`, () => page<boolean>(`${words}.test(document.body.innerText)`));
async function touch(words: RegExp, kind = "button, a"): Promise<void> {
  const at = await until(`${words} to touch on the page`, () => page<string>(`(() => { const e = [...document.querySelectorAll(${JSON.stringify(kind)})].find((e) => e.offsetParent && ${words}.test(e.textContent || e.placeholder || "")); if (!e) return ""; const r = e.getBoundingClientRect(); return JSON.stringify([(r.x + r.width / 2) * devicePixelRatio, (r.y + r.height / 2) * devicePixelRatio]); })()`));
  const [x, y] = JSON.parse(at) as [number, number], [left, top] = (await until("the page's window", () => screen().find((n) => /WebView/.test(n.kind)))).box;
  sh(`input tap ${Math.round(left + x)} ${Math.round(top + y)}`);
}
const who = () => page<string>(`fetch("/api/whoami").then(async (r) => r.ok ? (await r.json()).name ?? String(r.status) : String(r.status))`);
/** Qixi's own window for a phone, not the sign-in page. */
const inside = () => until("Qixi's window", () => page<boolean>(`!!document.querySelector(".phone-foot")`), 120_000);

// ---- the app ----

const start = () => sh(`am start -W -n ${APP}/.MainActivity`);
const stop = () => sh(`am force-stop ${APP}`);
const link = (url: string) => sh(`am start -W -a android.intent.action.VIEW -d ${quote(url)} -n ${APP}/.MainActivity`);
async function server(address: string): Promise<void> {
  sh(`am start -W -a ${APP}.SERVER -n ${APP}/.MainActivity`);
  await see(/Which Qixi server/, /TextView/);
  await tap(/./, /EditText/);
  await type(address);
  await tap(/^Open$/, /Button/);
}

const failures: string[] = [];
/** One thing to look at. The next one goes on after a failure, as each begins from a known place. */
async function check(what: string, run: () => Promise<void>): Promise<void> {
  const t = Date.now();
  try {
    await run();
    console.log(`ok    ${what} (${Math.round((Date.now() - t) / 1000)} s)`);
  } catch (e) {
    failures.push(what);
    // As it was: one failure isn't to look like seven.
    q.front.setSecureContext(tls);
    console.log(`FAILS ${what}: ${(e as Error).message}`);
    try {
      shot(`failed-${what.replace(/\W+/g, "-").slice(0, 40)}`);
      console.log(`      in front: ${front()}; on the screen: ${screen().map((x) => x.text).filter(Boolean).join(" / ").slice(0, 900)}`);
    } catch { /* the picture is all there is */ }
  }
}

const names = await onlyTestNames();
const there = await standInServices();
// A browser really goes to the made-up Google, at this computer's own address.
const at = new URL(there.endpoints.google.discovery).port;
adb("reverse", `tcp:${at}`, `tcp:${at}`);
const tls = { key: readFileSync(join(certs, "server.key"), "utf8"), cert: readFileSync(join(certs, "server.crt"), "utf8") };
/** As a server from before it knew this app: it doesn't see its name. */
let old = false;
const endpoints = { ...there.endpoints, github: { ...there.endpoints.github, authorize: "https://github.com/login/oauth/authorize" } };
/**
 * The server's half of notifications (Q0260), as its contract with the app says it: who asks is asked of the real server, with
 * the cookie that came. `asked`: each question.
 */
const notices = { there: false, on: true, running: false, next: 0, list: [] as object[], asked: [] as { after: string; hold: string; shown: string; host: string; status: number }[] };
function answerNotices(req: IncomingMessage, res: ServerResponse): boolean {
  const u = new URL(req.url ?? "/", "https://x");
  if (u.pathname !== "/api/notices" || !notices.there) return false;
  const get = (k: string) => u.searchParams.get(k) ?? "", after = Number(get("after")), end = Date.now() + 55_000;
  const say = (status: number, body: object) => {
    notices.asked.push({ after: get("after"), hold: get("hold"), shown: get("shown"), host: String(req.headers.host), status });
    res.writeHead(status, { "content-type": "application/json" }).end(JSON.stringify(body));
  };
  ask({ host: "127.0.0.1", port: PORT, path: "/api/whoami", headers: { host: `qixi.test:${PORT + 1}`, "x-forwarded-proto": "https", "x-forwarded-for": "203.0.113.9", "user-agent": String(req.headers["user-agent"]), ...(req.headers.cookie ? { cookie: req.headers.cookie } : {}) } }, (r) => {
    r.resume();
    if (r.statusCode !== 200) return say(403, { refused: true });
    const look = () => {
      if (res.destroyed) return;
      const fresh = notices.next > after ? notices.list : [];
      if (get("hold") !== "1" || fresh.length || !notices.running || !notices.on || Date.now() > end) return say(200, notices.on ? { on: true, running: notices.running, next: notices.next, notices: fresh } : { on: false });
      setTimeout(look, 200);
    };
    look();
  }).on("error", () => res.writeHead(502).end()).end();
  return true;
}
/** A made-up AI for the server's owner: it answers a question once it is let to. */
let answers = () => {};
const mayAnswer = new Promise<void>((ok) => (answers = ok));
const ai = createServer((req, res) => {
  res.setHeader("content-type", "application/json");
  if (req.url === "/v1/models") return void res.end(JSON.stringify({ data: [{ id: "made-up" }] }));
  req.resume().on("end", () => void mayAnswer.then(() => res.end(JSON.stringify({ choices: [{ message: { content: "It is done." } }] }))));
});
await new Promise<void>((ok) => ai.listen(0, "127.0.0.1", ok));
const config = e2eTmp("android-config-");
writeFileSync(join(config, "chat.json"), JSON.stringify({ provider: "openai-compatible", model: "made-up", baseUrl: `http://127.0.0.1:${(ai.address() as AddressInfo).port}/v1` }));
const q = await behindProxy(PORT, { B51_ENDPOINTS: JSON.stringify(endpoints), ZHINU_CONFIG_DIR: config, QIXI_WELCOME: "0" /* its window for somebody new would lie over what is touched here */ }, "tests/e2e/qixi/sign-in-with-server.ts", {
  tls,
  answer: answerNotices,
  change: (h) => (old ? { ...h, "user-agent": String(h["user-agent"]).replace(/ QixiApp\/\d+/, "") } : h),
});
q.people(["sign-in-with", "google"], `${GOOGLE_APP.id}\n${GOOGLE_APP.secret}\n`);
q.people(["sign-in-with", "github"], `${GITHUB_APP.id}\n${GITHUB_APP.secret}\n`);
/** Each time the app gave a server a code, and to which. */
const given: string[] = [];
q.front.on("request", (r) => void (r.url?.startsWith("/sign-in/app-back") && given.push(String(r.headers.host))));
/** The phone's browser came back with this, or any page says so. */
const comesBack = (query: string) => sh(`am start -W -a android.intent.action.VIEW -d ${quote(`${APP}://signed-in/?${query}`)} -p ${APP}`);
/** A program that isn't the app begins a sign-in for the app at Qixi, as a hostile server would. */
const askElsewhere = () => new Promise<string>((ok, no) => {
  const u = new URL(q.base), body = JSON.stringify({ service: "google" });
  request({ host: "127.0.0.1", port: u.port, path: "/sign-in", method: "POST", rejectUnauthorized: false, headers: { host: u.host, origin: u.origin, "user-agent": "QixiApp/2", "content-type": "application/json", "content-length": body.length } }, (r) => {
    let t = "";
    r.on("data", (d) => (t += d)).on("end", () => {
      const ask = /^\/sign-in\/app#([\w-]+)$/.exec(String((JSON.parse(t) as { to?: string }).to));
      if (ask) ok(ask[1]!);
      else no(new Error(`no beginning: ${t.slice(0, 200)}`));
    });
  }).on("error", no).end(body);
});
const away = async () => {
  const closed = new Promise((ok) => q.front.close(ok));
  q.front.closeAllConnections();
  await Promise.race([closed, sleep(3000)]);
};
/** Who is signed in for a check, also after one that failed with somebody else. */
async function signedIn(name: string): Promise<void> {
  if ((await who()) === name) return;
  link(q.invite(name, "editor"));
  await touch(new RegExp(`Sign in as ${name}`));
  await until(name, async () => (await who()) === name);
  await inside();
}
const backAgain = () => new Promise<void>((ok) => q.front.listen(PORT + 1, "127.0.0.1", ok));

await check("the first start opens app.qixi.app, which doesn't exist here: a plain page, never a white one", async () => {
  start();
  await see(/can't be reached just now/);
  await see(/app\.qixi\.app/);
  await see(/^Try again$/, /Button/);
  shot("first-start-server-away");
});

await check("another server: what isn't an address is refused, the right one shows the sign-in page", async () => {
  await tap(/^Change server$/, /Button/);
  await tap(/./, /EditText/);
  shot("which-server");
  for (const bad of ["http://qixi.test", "https://someone@qixi.test", "file:///system/etc/hosts", "javascript:alert(1)", "nothing here"]) {
    await type(bad.replace(/ /g, "%s"));
    await tap(/^Open$/, /Button/);
    await see(/Which Qixi server/, /TextView/);
  }
  await type(q.base.replace("https://", ""));
  await tap(/^Open$/, /Button/);
  await onPage(/Sign in to Qixi/);
  await onPage(/copy it and paste it here/);
  await onPage(/Change server/);
  shot("sign-in-page");
});

await check("the page has nothing of the app's in it, and its own files are closed to it", async () => {
  const odd = await page<string[]>(`Object.getOwnPropertyNames(window).filter((k) => /android|qixiapp|native|bridge|capacitor|cordova/i.test(k))`);
  same("objects of the app in the page", odd, []);
  // That the app puts no object into pages is read in the APK itself (check-apk.sh --closed). Files: no page may ask for one in
  // any browser, so here the web view itself is told to open one, and another app asks the app to.
  const hosts = "file:///system/etc/hosts";
  if (!/localhost/.test(sh("cat /system/etc/hosts"))) throw new Error("the phone has no such file to try with");
  const never = async (how: string) => {
    for (let i = 0; i < 8; i++, await sleep(400)) if (await page<boolean>(`/localhost|name="server"/.test(document.documentElement.textContent)`).catch(() => false)) throw new Error(`a file of the phone's is in the window: ${how}`);
  };
  await tell("Page.navigate", { url: hosts });
  await never("opened in the web view");
  stop();
  start();
  await onPage(/Sign in to Qixi/);
  for (const url of [hosts, `file:///data/user/0/${APP}/shared_prefs/qixi.xml`, "content://settings/system"]) {
    link(url);
    await never(url);
    same("the page", await page(`location.origin`), q.base);
  }
});

await check("an invitation pasted in the app signs in and shows Qixi", async () => {
  await touch(/sign-in/, "input");
  await type(q.invite("Ada", "editor"), typed);
  await touch(/^Continue$/);
  await onPage(/Sign in as Ada/);
  shot("invitation-pasted");
  await touch(/Sign in as Ada/);
  await inside();
  same("who is signed in", await who(), "Ada");
  await sleep(4000);
  shot("window");
});

await check("the app ended right after signing in, never having gone out of sight: still signed in", async () => {
  stop();
  start();
  await inside();
  same("who is signed in", await who(), "Ada");
});

await check("an icon on the home screen: offered once, opens the app, and not offered when there is one", async () => {
  const again = async () => {
    stop();
    start();
    await inside();
  };
  const never = async (why: string) => {
    await again();
    await sleep(6000);
    if (find(/Put Qixi on the home screen/)) throw new Error(`offered again ${why}`);
  };
  /** As if nobody had answered; into the same file, which stays the app's. */
  const forget = () => {
    stop();
    const kept = `/data/user/0/${APP}/shared_prefs/qixi.xml`;
    sh(`grep -v 'name="icon"' ${kept} > /data/local/tmp/kept.xml && cat /data/local/tmp/kept.xml > ${kept}`);
  };
  const asked = /Put Qixi on the home screen/;
  await see(asked);
  shot("icon-offered");
  // Turned while it is up, and back.
  sh("settings put system accelerometer_rotation 0");
  sh("settings put system user_rotation 1");
  await sleep(2500);
  await see(asked);
  shot("icon-offered-turned");
  sh("settings put system user_rotation 0");
  await sleep(2500);
  await page(`(window.stayed = 1, 1)`);
  // A link goes first; nobody answered, so it comes again once Qixi is quiet.
  link(`https://other.test:${PORT + 1}/sign-in#made-up-code`);
  await see(/Go to another server/);
  if (find(asked)) throw new Error("the question lies over an invitation");
  await tap(/^Cancel$/i, /Button/);
  await see(asked);
  // Back closes it, and is a no; the page is as it was.
  key("BACK");
  await until("the question gone", () => !find(asked));
  same("in front", front(), APP);
  same("the page", await page(`window.stayed`), 1);
  await never("after Back");
  // The app ended under the question: nobody answered. And the sign-in is there although the app never went out of sight.
  forget();
  await again();
  await see(asked);
  await again();
  same("who is signed in", await who(), "Ada");
  await see(asked);
  await tap(/^No thanks$/i, /Button/);
  // Ending the app in the same instant as the tap is nothing a person does; the answer is on the disk once the question is gone.
  await until("the question gone", () => !find(asked));
  if (!/name="icon" value="true"/.test(sh(`cat /data/user/0/${APP}/shared_prefs/qixi.xml`))) throw new Error("the no isn't on the disk");
  await never("after a no");
  forget();
  await again();
  await see(/Put Qixi on the home screen/);
  await tap(/^Add icon$/i, /Button/);
  await until("the phone's own question", () => front() !== APP);
  await sleep(1000);
  shot("icon-the-phones-question");
  await tap(/^Add (to home screen|automatically)$/i, /Button/);
  await sleep(2000);
  await never("after a yes");
  forget();
  await never("although there is one");
  stop();
  key("HOME");
  const icon = /^Qixi( \| .*)?$/;
  await see(icon);
  shot("icon-on-the-home-screen");
  await tap(icon);
  await until("the app from its icon", () => front() === APP);
  await inside();
});

await check("the icon can be asked for after a no: held down, and from the page", async () => {
  for (const ask of [() => void sh(`am start -W -a ${APP}.ICON -n ${APP}/.MainActivity`), () => page(`(location.href = "${APP}://icon", 1)`)]) {
    stop();
    start();
    await inside();
    await ask();
    await until("the phone's own question", () => front() !== APP);
    key("BACK");
    await until("the app again", () => front() === APP);
    await inside();
  }
});

await check("the keyboard doesn't cover what is typed", async () => {
  const box = await page<number>(`(() => { const t = [...document.querySelectorAll("textarea, input:not([type=file]):not([type=checkbox]), [contenteditable=true]")].find((e) => e.offsetParent && e.getBoundingClientRect().width > 80); if (!t) return -1; t.scrollIntoView({ block: "nearest" }); const r = t.getBoundingClientRect(); return JSON.stringify([r.x + r.width / 2, r.y + r.height / 2, devicePixelRatio, innerHeight]); })()`);
  const [x, y, scale, before] = JSON.parse(String(box)) as [number, number, number, number];
  const view = screen().filter((v) => /WebView/.test(v.kind)).at(0)!.box;
  sh(`input tap ${Math.round(view[0] + x * scale)} ${Math.round(view[1] + y * scale)}`);
  await until("the keyboard", () => /mInputShown=true/.test(sh("dumpsys input_method")));
  await sleep(1500);
  const [low, room] = JSON.parse(await page<string>(`JSON.stringify([document.activeElement.getBoundingClientRect().bottom, innerHeight, document.activeElement.tagName])`)) as [number, number];
  shot("keyboard");
  if (!(room < before - 100 && low <= room + 1)) throw new Error(`the field ends at ${low}, the page at ${room} (${before} without a keyboard)`);
  key("BACK");
  await sleep(1000);
});

await check("the sign-in is kept between starts", async () => {
  key("HOME");
  await sleep(1500);
  stop();
  start();
  await inside();
  same("who is signed in", await who(), "Ada");
});

await check("Back goes back in Qixi first, then out, and the app comes back as it was", async () => {
  await page(`(window.stayed = 1, 1)`);
  await page(`(setTimeout(() => location.assign("/niulang/"), 50), 1)`);
  await until("Niulang", () => page<boolean>(`location.pathname === "/niulang/"`));
  await sleep(4000);
  shot("niulang");
  key("BACK");
  await until("the page before", () => page<boolean>(`location.pathname === "/"`));
  await inside();
  same("in front", front(), APP);
  key("BACK");
  await until("the phone's own screen", () => front() !== APP);
  start();
  await inside();
});

await check("a minute in another app, and the server ended the connection: back in Qixi the page is live within 10 s", async () => {
  const lines = new Set<{ destroy(): unknown; destroyed: boolean }>();
  q.front.on("upgrade", (_, line) => lines.add(line));
  const other = () => sh("am start -W -a android.settings.SETTINGS");
  stop();
  start();
  await inside();
  await sleep(3000);
  await page(`(window.seen = [], document.addEventListener("visibilitychange", () => window.seen.push(document.visibilityState)), 1)`);
  other();
  await sleep(3000);
  start();
  same("what the page heard", await until("the page in sight", () => page<string>(`window.seen.length > 1 && window.seen.join()`)), "hidden,visible");
  if (![...lines].some((l) => !l.destroyed)) throw new Error("no connection to end");
  other();
  same("in front", front() === APP, false);
  await sleep(35_000);
  for (const l of lines) l.destroy();
  lines.clear();
  await sleep(25_000);
  start();
  await until("the page live again", async () => [...lines].some((l) => !l.destroyed) && (await page<boolean>(`!!document.querySelector(".phone-foot") && !/Connection lost|Nothing heard from Qixi|Qixi is back|can't be reached/.test(document.body.innerText)`)), 10_000);
  shot("back-after-a-minute");
});

await check("another site opens in the phone's browser, not in the app, and only when somebody touched the page", async () => {
  const quiet = async (code: string) => {
    await inside();
    await sleep(6000); // a touch counts for five seconds
    await page(`(setTimeout(() => ${code}, 50), 1)`, false);
  };
  const stays = async (after: string) => {
    same(`in front after ${after}`, front(), APP);
    same("the page", await page(`location.origin`, false), q.base);
  };
  // As when the server took long: nothing opens by itself, and the person is asked.
  for (const [code, asks] of [[`location.assign("https://example.com/")`, /^Open example\.com\?$/], [`window.open("https://example.com/", "_blank", "noopener")`, /^Open example\.com\?$/], [`location.assign("mailto:a@example.com")`, /^Open mailto:a@example\.com\?$/]] as const) {
    await quiet(code);
    await see(asks);
    await stays(code);
    if (/window/.test(code)) shot("a-late-link");
    await tap(/^Cancel$/i, /Button/);
    await sleep(1500);
    await stays(`Cancel after ${code}`);
  }
  await quiet(`window.open("https://example.com/", "_blank", "noopener")`);
  await see(/^Open example\.com\?$/);
  await tap(/^Open$/i, /Button/);
  await until("the browser", () => front() === "com.android.chrome");
  start();
  await quiet(`location.assign("${APP}://icon")`);
  await sleep(3000);
  await stays("the icon's address without a touch");
  await page(`(window.open("https://example.com/", "_blank", "noopener"), 1)`);
  await until("the browser", () => front() === "com.android.chrome");
  start();
  await inside();
  same("the page", await page(`location.origin`), q.base);
});

const wantBoth = `(window.got = "", navigator.mediaDevices.getUserMedia({ video: true, audio: true }).then((s) => { window.got = s.getTracks().map((t) => t.kind).sort().join(); s.getTracks().forEach((t) => t.stop()); }, (e) => { window.got = e.name; }), 1)`;
await check("camera and microphone: the app asks for this server, Android for the app, then the page has them", async () => {
  await page(wantBoth);
  await see(/Let qixi\.test:\d+ use the camera and the microphone/);
  shot("camera-asked-by-the-app");
  await tap(/^Not now$/i, /Button/);
  same("after a no", await until("an answer", () => page<string>(`window.got`)), "NotAllowedError");
  await page(wantBoth);
  await tap(/^Allow$/i, /Button/);
  await see(/take pictures/i);
  shot("camera-asked");
  await tap(/while using the app/i, /Button/);
  await see(/record audio/i);
  await tap(/while using the app/i, /Button/);
  same("what the page got", await until("an answer", () => page<string>(`window.got`)), "audio,video");
});

await check("a copied key: the page may not read it, which is why Gemini's page has a box here, and pasting into a box works", async () => {
  const key = "copied-key-0123456789";
  await inside();
  // By a finger on a button, as a person does it: a page that nobody touched has no focus, and then nothing may be copied or read.
  const byTouch = async (name: string, code: string) => {
    await page(`(() => { delete window.did; const b = document.createElement("button"); b.id = "try-touch"; b.textContent = ${JSON.stringify(name)}; b.style = "position:absolute;top:30%;left:10%;z-index:99999;padding:20px"; b.onclick = () => ${code}.then((t) => (window.did = "did: " + (t ?? "")), (e) => (window.did = "refused: " + e.name + ": " + e.message)); document.body.append(b); return 1; })()`);
    await touch(new RegExp(`^${name}$`));
    const did = await until(`${name} answered`, () => page<string>(`window.did ?? ""`));
    await page(`(document.querySelector("#try-touch").remove(), 1)`);
    return did;
  };
  same("copying", await byTouch("Try copying", `navigator.clipboard.writeText(${JSON.stringify(key)})`), "did: ");
  const read = await byTouch("Try reading", "navigator.clipboard.readText()");
  console.log(`      the page reading what was copied: ${read}`);
  // If this ever works, Gemini's page (Q0210) can have its Paste button in the app too.
  if (!read.startsWith("refused: ")) throw new Error(`the app lets the page read what was copied: ${read}`);
  await page(`(() => { const i = document.createElement("input"); i.type = "password"; i.id = "try-paste"; i.style = "position:fixed;top:40%;left:10%;z-index:99999"; document.body.append(i); i.focus(); return 1; })()`);
  sh("input keyevent KEYCODE_PASTE");
  same("pasted into a box", await until("something pasted", () => page<string>(`document.querySelector("#try-paste").value`)), key);
  await page(`(document.querySelector("#try-paste").remove(), 1)`);
});

await check("a file of the phone's goes to the page once it is chosen", async () => {
  sh(`mkdir -p /sdcard/Download && echo hello > /sdcard/Download/qixi-try.kicad_sch`);
  // In the page and hidden, as Qixi's own are: one that is nowhere may be cleaned away while the person chooses. Three times, as it once came to nothing.
  for (const round of [1, 2, 3]) {
  await page(`(() => { window.file = ""; const i = document.createElement("input"); i.type = "file"; i.hidden = true; document.body.append(i); i.accept = ".kicad_sch"; i.onchange = async () => { window.file = i.files[0].name + ":" + (await i.files[0].text()).trim(); }; i.click(); return 1; })()`);
  await until("Android's file window", () => /documentsui/.test(front()));
  if (!find(/qixi-try/)) {
    await tap(/Show roots/);
    await tap(/^Downloads?$/);
  }
  await see(/qixi-try/);
  if (round === 1) shot("choose-a-file");
  await tap(/qixi-try/);
  same("the file", await until("the file in the page", () => page<string>(`window.file`)).catch(async (e: Error) => { throw new Error(`${e.message}, round ${round}; the page says ${JSON.stringify(await page(`String(window.file)`))}`); }), "qixi-try.kicad_sch:hello");
  }
});

await check("a photo for the page: without Android's yes the camera doesn't open, and the page hears that there is none", async () => {
  sh(`pm revoke ${APP} android.permission.CAMERA`); // ends the app
  start();
  await inside();
  await page(`(() => { window.photo = ""; const i = document.createElement("input"); i.type = "file"; i.hidden = true; document.body.append(i); i.accept = "image/*"; i.capture = "environment"; i.oncancel = () => { window.photo = "none"; }; i.onchange = () => { window.photo = "one"; }; i.click(); return 1; })()`);
  await see(/take pictures/i);
  await tap(/Don.t allow/i, /Button/);
  same("what the page heard", await until("an answer", () => page<string>(`window.photo`)), "none");
  same("in front", front(), APP);
  sh(`pm grant ${APP} android.permission.CAMERA`);
});

/** The page's own input for what was shared, touched by a finger: what it got. */
async function takeShared(accept = "application/x-qixi-shared"): Promise<string> {
  await page(`(() => { document.querySelector("#take")?.remove(); window.took = ""; const b = document.createElement("button"); b.id = "take"; b.textContent = "Take it"; b.style = "position:absolute;top:30%;left:10%;z-index:99999;padding:20px"; b.onclick = () => { const i = document.createElement("input"); i.type = "file"; i.multiple = true; i.hidden = true; i.accept = ${JSON.stringify(accept)}; b.after(i); i.oncancel = () => { window.took = "none"; }; i.onchange = async () => { window.took = (await Promise.all([...i.files].map(async (f) => f.name + ":" + (await f.text()).trim()))).join(); }; i.click(); }; document.body.append(b); return 1; })()`);
  await touch(/^Take it$/);
  const took = await until("what the page took", () => page<string>(`window.took`), 15_000).catch(() => "nothing heard");
  await page(`(document.querySelector("#take")?.remove(), 1)`);
  return took;
}
/** In Android's own file window: the files pressed, then Share, then Qixi in the list. */
async function shareFiles(names: RegExp[]): Promise<void> {
  sh("am force-stop com.google.android.documentsui");
  sh("am start -W -a android.intent.action.VIEW_DOWNLOADS");
  const { box: [l, t, r, b] } = await see(names[0]!);
  const x = Math.round((l + r) / 2), y = Math.round((t + b) / 2);
  sh(`input swipe ${x} ${y} ${x} ${y} 1200`);
  await see(/1 selected/);
  for (const more of names.slice(1)) await tap(more);
  await tap(/^Share$/);
  // The first apps in the list are Android's choice, the others stand below.
  await see(/^Sharing /);
  for (let i = 0; i < 5 && !find(/^Qixi$/); i++) {
    sh("input swipe 540 1800 540 700 400");
    await sleep(800);
  }
  await see(/^Qixi$/, undefined, 5000);
  shot(`share-list-${names.length}`);
  await tap(/^Qixi$/);
  await until("the app", () => front() === APP);
}
/** The address of each page that the server was asked for with something shared. */
const shares: string[] = [];
q.front.on("request", (r) => void (/[?&]share/.test(r.url ?? "") && /text\/html/.test(String(r.headers.accept)) && shares.push(String(r.url))));
/** The real page's question about it. */
const asksWhere = (words: RegExp) => until(`the page's question: ${words}`, () => page<boolean>(`${words}.test(document.querySelector('[data-testid="shared-in"]')?.textContent ?? "")`), 90_000);
const newShare = (before: number) => until("the page that asks where to put it", () => shares[before]);

await check("files shared from another app: one, then two; to the page that asks, once, and never anything else", async () => {
  sh(`mkdir -p /sdcard/Download && echo one > /sdcard/Download/share-one.txt && echo two > /sdcard/Download/share-two.txt`);
  start();
  await inside();
  let was = shares.length;
  await shareFiles([/share-one/]);
  same("the address", await newShare(was), "/?share=app&n=1&kind=file");
  await inside();
  await asksWhere(/file/);
  shot("shared-in");
  await touch(/^Leave it$/);
  // Any other input gets the phone's file window, not this file.
  await page(`(() => { window.other = ""; const i = document.createElement("input"); i.type = "file"; i.hidden = true; document.body.append(i); i.oncancel = () => { window.other = "none"; }; i.onchange = () => { window.other = "a file"; }; i.click(); return 1; })()`);
  await until("Android's file window", () => /documentsui/.test(front()));
  key("BACK");
  if (!(await until("the app again", () => front() === APP, 5000).catch(() => false))) key("BACK");
  await until("the app again", () => front() === APP);
  same("what another input got", await until("an answer", () => page<string>(`window.other`)), "none");
  same("what the page took", await takeShared(), "share-one.txt:one");
  const again = await takeShared();
  if (!["none", "nothing heard"].includes(again) || front() !== APP) throw new Error(`a second time: ${again}, in front ${front()}`);
  was = shares.length;
  await shareFiles([/share-one/, /share-two/]);
  same("the address", await newShare(was), "/?share=app&n=2&kind=file");
  await inside();
  await asksWhere(/2|two/);
  await touch(/^Leave it$/);
  same("what the page took", (await takeShared()).split(",").sort().join(), "share-one.txt:one,share-two.txt:two");
});

const send = (more: string) => sh(`am start -W -a android.intent.action.SEND ${more} -n ${APP}/.MainActivity`);
await check("a link shared from another app opens in Qixi; words alone and paths of the phone don't", async () => {
  let was = shares.length;
  send(`-t text/plain --es android.intent.extra.TEXT ${quote("Look: https://www.example.com/p?a=1&b=2.")}`);
  same("the address", await newShare(was), `/?share-url=${encodeURIComponent("https://www.example.com/p?a=1&b=2")}`);
  await inside();
  was = shares.length;
  send(`-t text/plain --es android.intent.extra.TEXT ${quote("no address in this")}`);
  send(`-t text/plain --eu android.intent.extra.STREAM ${quote(`file:///data/user/0/${APP}/shared_prefs/qixi.xml`)}`);
  await sleep(4000);
  same("pages asked for", shares.slice(was), []);
  const got = await takeShared();
  if (/server|xml/.test(got)) throw new Error(`a file of the app's own went to the page: ${got}`);
});

/** The regular look is planned. */
const jobs = () => /waiting|pending|active|ready|backing-off/.test(sh(`cmd jobscheduler get-job-state ${APP} 1 || true`));
const waits = () => new RegExp(`ServiceRecord.*${APP.replace(/\./g, "\\.")}/\\.NoticeWait`).test(sh(`dumpsys activity services ${APP}`));
/** The titles that Android shows of the app now, its own line for the waiting left out. */
const showing = () => [...sh("dumpsys notification --noredact").matchAll(/NotificationRecord\([^)]*pkg=app\.qixi\.mobile[\s\S]*?android\.title=String \(([^)]*)\)/g)].map((m) => m[1]!).filter((t) => !/waits for/.test(t));
const notice = (title: string, open: string, kind = "answer") => {
  notices.list = [{ id: ++notices.next, kind, title, body: "", open }];
  notices.asked.length = 0;
};
const askedBy = (hold: string) => until(`a question with hold=${hold}`, () => notices.asked.find((a) => a.hold === hold), 90_000);

await check("notifications: Android asks once they are turned on, and the server hears that the phone shows them", async () => {
  notices.there = true;
  same("looks before", [jobs(), waits()], [false, false]);
  await page(`(setTimeout(() => location.assign("${APP}://notices"), 50), 1)`, false);
  await see(/send you notifications/);
  shot("notifications-asked");
  await tap(/^Allow$/i, /Button/);
  const first = await askedBy("0");
  same("the first question", first, { after: "0", hold: "0", shown: "1", host: new URL(q.base).host, status: 200 });
  same("the regular look", jobs(), true);
  same("in front", front(), APP);
});

await check("an answer that is ready while the app is out of sight: a notification, and a tap opens its chat", async () => {
  notices.running = true;
  notices.asked.length = 0;
  key("HOME");
  await until("the app asks", waits);
  same("the page knows that nobody sees it", await until("the page out of sight", () => page<boolean>(`document.visibilityState === "hidden"`)), true);
  await sleep(3000);
  notice("Your drawing is ready", "/?chat=from-a-notice");
  notices.running = false;
  await until("the notification", () => showing().includes("Your drawing is ready"));
  await until("the end of the asking", () => !waits());
  sh("cmd statusbar expand-notifications");
  await see(/Your drawing is ready/);
  shot("notification");
  await tap(/Your drawing is ready/);
  await until("the chat", () => page<boolean>(`performance.getEntriesByType("navigation")[0].name.endsWith("/?chat=from-a-notice")`));
  same("still shown", showing(), []);
  await inside();
});

await check("back in sight the asking ends, and somebody who comes right back does no harm", async () => {
  notices.running = true;
  for (let i = 0; i < 5; i++) {
    key("HOME");
    start();
  }
  await sleep(12_000); // Android ends an app after ten seconds that broke its word about such a service
  await inside();
  same("asks", waits(), false);
  same("crashes", /FATAL EXCEPTION|ForegroundServiceDidNot/.test(sh(`logcat -d -t 2000 *:E`)), false);
});

await check("the line that Android shows meanwhile has a button that ends the asking (Q0410)", async () => {
  notices.running = true;
  key("HOME");
  await until("the app asks", waits);
  sh("cmd statusbar expand-notifications");
  await see(/Qixi waits for an answer/);
  // Android may show the line folded, without its buttons.
  if (!find(/^Stop waiting/i)) await tap(/^Expand/i);
  await see(/^Stop waiting/i);
  shot("waiting-with-its-button");
  await tap(/^Stop waiting/i);
  await until("the end of the asking", () => !waits());
  sh("cmd statusbar collapse");
  notices.running = false;
  start();
  await inside();
});

await check("the regular look finds that somebody calls; a notice that leads elsewhere opens Qixi; another app can't open pages", async () => {
  notices.running = false;
  key("HOME");
  await until("nothing runs", () => !waits());
  notice("Mei calls you", "//evil.example/", "called");
  sh(`cmd jobscheduler run -f ${APP} 1`);
  await until("the notification", () => showing().includes("Mei calls you"));
  same("asked", (await askedBy("0")).shown, "1");
  sh("cmd statusbar expand-notifications");
  await tap(/Mei calls you/);
  await until("the app", () => front() === APP);
  await inside();
  same("the page", await page(`location.origin`), q.base);
  await page(`(window.here = 1)`);
  sh(`am start -W -a ${APP}.NOTICE --es open /niulang/ --es server ${q.base} --es key guessed -n ${APP}/.MainActivity`);
  await sleep(3000);
  same("the same page as before", await page(`window.here`), 1);
});

await check("with the phone asleep (Doze), for the record", async () => {
  notices.running = true;
  key("HOME");
  await until("the app asks", waits);
  key("SLEEP");
  sh("dumpsys battery unplug");
  console.log(`      deep sleep: ${sh("dumpsys deviceidle force-idle").trim()}`);
  await sleep(70_000); // longer than one question is held
  notice("Ready in the night", "/");
  notices.running = false;
  const t = Date.now(), came = await until("the notification", () => showing().includes("Ready in the night"), 60_000).then(() => `came after ${Math.round((Date.now() - t) / 1000)} s`, () => "didn't come within a minute");
  console.log(`      a notification in Doze ${came}`);
  sh("dumpsys deviceidle unforce");
  sh("dumpsys battery reset");
  key("WAKEUP");
  sh("wm dismiss-keyguard");
  start();
  await inside();
});

await check("turned off at the server, and after signing out: nothing asks any more, and what is shown goes", async () => {
  notices.running = false;
  key("HOME");
  await until("nothing runs", () => !waits());
  notice("Still here", "/");
  sh(`cmd jobscheduler run -f ${APP} 1`);
  await until("the notification", () => showing().includes("Still here"));
  notices.on = false;
  sh(`cmd jobscheduler run -f ${APP} 1`);
  await until("off", () => !jobs() && !showing().length);
  // On again: Android has its answer, so the app asks for this server.
  notices.on = true;
  notices.list = [];
  start();
  await inside();
  await page(`(setTimeout(() => location.assign("${APP}://notices"), 50), 1)`, false);
  await see(/Show notifications from qixi\.test/);
  shot("notifications-asked-by-the-app");
  await tap(/^Allow$/i, /Button/);
  await until("on", jobs);
  q.people(["sign-out", "Ada"]);
  await page(`(setTimeout(() => location.assign("/sign-in"), 50), 1)`);
  await until("off", () => !jobs());
  notices.there = false;
});

await check("shared while nobody is signed in: it waits, and goes to the page after the sign-in", async () => {
  await onPage(/Sign in to Qixi/);
  const was = shares.length;
  await shareFiles([/share-one/]);
  await sleep(4000);
  same("pages asked for", shares.slice(was), []);
  link(q.invite("Ada", "editor"));
  await touch(/Sign in as Ada/);
  same("the address", await newShare(was), "/?share=app&n=1&kind=file");
  await inside();
  await asksWhere(/file/);
  await touch(/^Leave it$/);
  same("what the page took", await takeShared(), "share-one.txt:one");
});

await check("a picture shared from another app goes into the chat's message with one tap on the page, unsent", async () => {
  await signedIn("Ada");
  const png = join(shots, "share-picture.png");
  writeFileSync(png, readFileSync(join(import.meta.dirname, "../../../apps/zhinu/web/public/icon-maskable.png")));
  adb("push", png, "/sdcard/Download/share-picture.png");
  const was = shares.length;
  await shareFiles([/share-picture/]);
  same("the address", await newShare(was), "/?share=app&n=1&kind=image");
  await asksWhere(/picture/);
  shot("shared-picture");
  await touch(/^In the chat message$/);
  await until("the picture in the message", () => page<boolean>(`!!document.querySelector(".chat-frame img, .phone-foot img")`));
  same("sent", await page(`document.querySelectorAll(".msg-user").length`), 0);
  same("in front", front(), APP);
  shot("shared-picture-in-the-message");
});

/** Presses something of the page's by its words or name, where the finger isn't what is tried. */
const press = (words: RegExp, kind = "button, a, [role=tab]") => until(`${words} pressed`, () => page<boolean>(`(() => { const e = [...document.querySelectorAll(${JSON.stringify(kind)})].find((e) => e.offsetParent && [e.textContent, e.getAttribute("aria-label"), e.title].some((t) => ${words}.test((t ?? "").trim()))); e?.click(); return !!e; })()`));
const here = () => page<{ way: string; shown?: boolean } | null>(`fetch("/api/notices").then((r) => r.json()).then((n) => n.here ?? null)`);
await check("with the real page and server: on in Settings, one to try comes once the app is out of sight, off with the sign-out", async () => {
  await press(/^Windows?:/);
  await press(/^Settings$/);
  await press(/^Notifications$/);
  await touch(/^Turn on$/);
  await see(/Show notifications from qixi\.test/);
  await tap(/^Not now$/i, /Button/);
  await until("the server hears of the no", async () => (await here())?.shown === false);
  same("looks", jobs(), false);
  await touch(/^Turn off$/);
  await touch(/^Turn on$/);
  await tap(/^Allow$/i, /Button/);
  await until("the server hears of the yes", async () => (await here())?.shown === true);
  await onPage(/On, on this device/);
  shot("notifications-in-settings");
  await touch(/^Send one to try$/);
  await sleep(2000);
  key("HOME");
  const title = await until("the notification", () => showing()[0]);
  console.log(`      the real server's: ${title}`);
  await until("the end of the asking", () => !waits());
  sh("cmd statusbar expand-notifications");
  shot("notification-of-the-real-server");
  await tap(new RegExp(title.replace(/\W/g, ".")));
  await until("the app", () => front() === APP);
  await inside();
  q.people(["sign-out", "Ada"]);
  await page(`(setTimeout(() => location.assign("/sign-in"), 50), 1)`);
  await until("off", () => !jobs());
  link(q.invite("Ada", "editor"));
  await touch(/Sign in as Ada/);
  await inside();
});

await check("Tell me when it's ready, touched beside an answer that is being made: the notification comes with the answer, and leads to its chat", async () => {
  link(q.invite("Ida", "owner"));
  await touch(/Sign in as Ida/);
  await until("Ida", async () => (await who()) === "Ida");
  await inside();
  same("looks before", [jobs(), waits(), showing()], [false, false, []]);
  await touch(/./, ".phone-foot .chat-input textarea");
  sh("input text Draw%san%sLED");
  await press(/^Send$/);
  await onPage(/Working…/);
  shot("tell-me");
  await touch(/^Tell me when it's ready$/);
  await see(/Show notifications from qixi\.test/);
  await tap(/^Allow$/i, /Button/);
  await until("the server hears of the yes", async () => (await here())?.shown === true);
  key("HOME");
  await until("the app asks", waits);
  await sleep(3000);
  same("shown before the answer", showing(), []);
  answers();
  const title = await until("the notification", () => showing()[0]);
  console.log(`      the real answer's: ${title}`);
  await until("the end of the asking", () => !waits());
  sh("cmd statusbar expand-notifications");
  shot("notification-of-a-real-answer");
  await tap(new RegExp(title.replace(/\W/g, ".")));
  await until("the app", () => front() === APP);
  await inside();
  await onPage(/It is done\./);
  shot("the-answer-after-the-tap");
  q.people(["sign-out", "Ida"]);
  await page(`(setTimeout(() => location.assign("/sign-in"), 50), 1)`);
  await until("off", () => !jobs());
  link(q.invite("Ada", "editor"));
  await touch(/Sign in as Ada/);
  await inside();
});

await check("the server away: a plain page with Try again, and Qixi again once it is back", async () => {
  await signedIn("Ada");
  await away();
  stop();
  start();
  await see(/can't be reached just now/);
  shot("server-away");
  await tap(/^Try again$/, /Button/);
  await see(/can't be reached just now/);
  await backAgain();
  await tap(/^Try again$/, /Button/);
  await inside();
  same("who is signed in", await who(), "Ada");
});

await check("a certificate that isn't the server's is never let through", async () => {
  q.front.setSecureContext(selfSignedCert(["qixi.test"], ["127.0.0.1"]));
  q.front.closeAllConnections();
  stop();
  start();
  await see(/isn't safe/);
  shot("wrong-certificate");
  // The same with Qixi open before, when its page loads again.
  q.front.setSecureContext(tls);
  await tap(/^Try again$/, /Button/);
  await inside();
  q.front.setSecureContext(selfSignedCert(["qixi.test"], ["127.0.0.1"]));
  q.front.closeAllConnections();
  await page(`(setTimeout(() => location.reload(), 50), 1)`);
  await see(/isn't safe/);
  q.front.setSecureContext(tls);
  await tap(/^Try again$/, /Button/);
  await inside();
  // And on the way to another page of it.
  q.front.setSecureContext(selfSignedCert(["qixi.test"], ["127.0.0.1"]));
  q.front.closeAllConnections();
  await page(`(setTimeout(() => location.assign("/niulang/"), 50), 1)`);
  await see(/isn't safe/);
  q.front.setSecureContext(tls);
  await server(q.base);
  await inside();
});

await check("another server gets nothing of the last one, and coming back means signing in again", async () => {
  await signedIn("Ada");
  const left = `(async () => JSON.stringify([localStorage.getItem("mark"), /mark=ada/.test(document.cookie), (await indexedDB.databases()).some((d) => d.name === "mark")]))()`;
  await page(`(async () => { localStorage.setItem("mark", "ada"); document.cookie = "mark=ada; Secure; Max-Age=9999"; await new Promise((ok, no) => { const o = indexedDB.open("mark"); o.onsuccess = () => (o.result.close(), ok()); o.onerror = no; }); await caches.open("mark"); return 1; })()`);
  same("what is there before", await page(left), `["ada",true,true]`);
  same("who is signed in before", await who(), "Ada");
  await server(`https://other.test:${PORT + 1}`);
  await until("the other server's answer", () => page<boolean>(`location.hostname === "other.test"`));
  shot("another-server");
  // Android's yes is the app's: without the app's own question this server would have both now.
  await page(wantBoth);
  await see(/Let other\.test:\d+ use the camera and the microphone/);
  same("before anybody said yes", await page(`window.got`), "");
  await tap(/^Not now$/i, /Button/);
  same("after a no", await until("an answer", () => page<string>(`window.got`)), "NotAllowedError");
  await server(q.base);
  await onPage(/Sign in to Qixi/);
  same("what is left", await page(left), `[null,false,false]`);
  // The app says that the program's own files may stay (Q0180): whether they do, for the record.
  console.log(`      the worker's store after another server: ${(await page<boolean>(`caches.has("mark")`)) ? "stays" : "gone"}`);
  same("who is signed in", await who(), "403");
});

await check("an invitation opened in the app, with Google: through the phone's browser and back", async () => {
  link(q.invite("Mei", "editor"));
  await onPage(/Sign in as Mei/);
  await touch(/Sign in with Google/);
  // The made-up Google says yes at once, so the browser may be gone before anybody sees it.
  await onPage(/Add mei@example\.com to Mei/);
  shot("is-this-your-account");
  await touch(/^Add it$/);
  await inside();
  same("who is signed in", await who(), "Mei");
  if (!there.asked.some((a) => a.path === "/google/token")) throw new Error("the made-up Google was never asked");
  same("in front", front(), APP);
  // Signed in anew, on another visit to this server: the icon was answered long ago.
  await sleep(8000);
  if (find(/Put Qixi on the home screen/)) throw new Error("asked about the icon again");
  shot("after-google");
});

await check("Google alone, on a phone that nobody signed in on; a code from elsewhere does nothing", async () => {
  await server(`https://other.test:${PORT + 1}`);
  await until("the other server", () => page<boolean>(`location.hostname === "other.test"`));
  await server(q.base);
  await onPage(/Sign in to Qixi/);
  const ours = `of=${encodeURIComponent(q.base)}&pass=made-up`, before = given.length;
  // Nobody began to sign in: the app gives it to nobody.
  comesBack(ours);
  await sleep(3000);
  same("codes given to a server", given.slice(before), []);
  // Somebody did: only what says that it is this server's goes there, and the server refuses it.
  same("a sign-in under way", await page(`fetch("/sign-in", { method: "POST", headers: { "content-type": "application/json" }, body: '{"service":"google"}' }).then((r) => r.status)`), 200);
  comesBack("code=made-up");
  await see(/Not in the app yet/);
  await tap(/^OK$/i, /Button/);
  comesBack(`of=${encodeURIComponent("https://app.qixi.app")}&pass=made-up`);
  await see(/Not signed in/);
  await tap(/^OK$/i, /Button/);
  same("codes given to a server", given.slice(before), []);
  comesBack(ours);
  await onPage(/That didn't work/);
  same("codes given to a server", given.slice(before), [new URL(q.base).host]);
  same("who is signed in", await who(), "403");
  await touch(/^Back to Qixi$/);
  await onPage(/Sign in to Qixi/);
  await touch(/Sign in with Google/);
  await inside();
  same("who is signed in", await who(), "Mei");
});

await check("refused after Google, then an invitation: it opens, although the address differs only after #", async () => {
  await server(`https://other.test:${PORT + 1}`);
  await until("the other server", () => page<boolean>(`location.hostname === "other.test"`));
  await server(q.base);
  const was = there.is;
  there.is = { ...was, sub: "stranger-1", email: "stranger@example.com" };
  await touch(/Sign in with Google/);
  await onPage(/Only for people who were invited/);
  same("the page", await page(`location.pathname`), "/sign-in");
  there.is = was;
  link(q.invite("Cleo", "viewer"));
  await touch(/Sign in as Cleo/);
  await inside();
  same("who is signed in", await who(), "Cleo");
  // Mei again, for what follows.
  link(q.invite("Mei", "editor"));
  await touch(/Sign in as Mei/);
  await until("Mei", async () => (await who()) === "Mei");
});

await check("a server that sends somebody to sign in at another one doesn't get the code", async () => {
  const other = `https://other.test:${PORT + 1}`;
  await server(other);
  await until("the other server", () => page<boolean>(`location.hostname === "other.test"`));
  // As a hostile server does: the app is made to wait, and the browser gets what that server began at Qixi.
  await page(`(document.cookie = "__Host-qixi_app=made-up; Secure; Path=/", 1)`);
  const before = given.length, tokens = () => there.asked.filter((a) => a.path === "/google/token").length, had = tokens();
  sh(`am start -W -a android.intent.action.VIEW -d ${quote(`${q.base}/sign-in/app#${await askElsewhere()}`)} -p com.android.chrome`);
  await until("the app's refusal", async () => {
    if (find(/^Not signed in$/)) return true;
    // Chrome may want a tap before it opens an app.
    const b = find(/^(Open the Qixi app|Continue)$/);
    if (b) sh(`input tap ${Math.round((b.box[0] + b.box[2]) / 2)} ${Math.round((b.box[1] + b.box[3]) / 2)}`);
    return false;
  });
  shot("a-code-of-another-server");
  same("Google said yes", tokens(), had + 1);
  await tap(/^OK$/i, /Button/);
  await sleep(2000);
  same("codes given to a server", given.slice(before), []);
  same("the page", await page(`location.origin`), other);
  await server(q.base);
  await onPage(/Sign in to Qixi/);
  same("who is signed in", await who(), "403");
});

await check("an invitation to one knowledge base, tapped and pasted: signed in there; a way to another site is left out", async () => {
  const to = (person: string, go: string) => q.invite(person, "editor").replace("/sign-in#", `/sign-in?go=${encodeURIComponent(go)}#`);
  const landed = async (person: string, path: string) => {
    await touch(new RegExp(`Sign in as ${person}`));
    await until(`${person} at ${path}`, async () => (await who()) === person && (await page(`location.origin + location.pathname`)) === q.base + path);
  };
  link(to("Dora", "/niulang/"));
  await landed("Dora", "/niulang/");
  await server(to("Emil", "/niulang/"));
  await landed("Emil", "/niulang/");
  link(to("Dora", "//example.com/"));
  await landed("Dora", "/");
  // Pasted on the sign-in page itself, then Mei for what follows.
  await server(`https://other.test:${PORT + 1}`);
  await until("the other server", () => page<boolean>(`location.hostname === "other.test"`));
  await server(q.base);
  await touch(/sign-in/, "input");
  await type(to("Mei", "/niulang/"), typed);
  await touch(/^Continue$/);
  await landed("Mei", "/niulang/");
  await server(q.base);
  await inside();
});

await check("an invitation for another server asks first", async () => {
  await signedIn("Mei");
  link(`https://other.test:${PORT + 1}/sign-in#made-up-code`);
  await see(/Go to another server/);
  shot("invitation-for-another-server");
  await tap(/^Cancel$/i, /Button/);
  same("who is signed in", await who(), "Mei");
});

await check("a server from before it knew the app: it says so, and a link works", async () => {
  old = true;
  await server(`https://other.test:${PORT + 1}`);
  await until("the other server", () => page<boolean>(`location.hostname === "other.test"`));
  await server(q.base);
  await touch(/Sign in with GitHub/);
  await see(/Not in the app yet/);
  shot("an-older-server");
  await tap(/^OK$/i, /Button/);
  link(q.invite("Bo", "viewer"));
  await touch(/Sign in as Bo/);
  await inside();
  same("who is signed in", await who(), "Bo");
  old = false;
});

await check("dark", async () => {
  sh("cmd uimode night yes");
  await sleep(3000);
  shot("dark");
  await server(`https://nowhere.test`);
  await see(/can't be reached just now/);
  shot("dark-away");
});

names.close();
there.close();
ai.close();
ai.closeAllConnections();
await q.stop();
console.log(failures.length ? `${failures.length} failed` : "all passed");
process.exit(failures.length ? 1 : 0);
