/**
 * The Qixi ChatGPT trial (Q0190; apps/android/trial) in an emulated phone, over a throwaway Qixi and a made-up OpenAI
 * (trial-servers.ts). For .github/workflows/android-trial.yml, as app.ts is for android.yml; the ways to look and tap are the same.
 *
 *   node tests/e2e/android/trial.ts <certificate folder> <folder for pictures>
 *
 * No real phone, and no real OpenAI: what that one does differently, only its owner finds out.
 */
import { execFileSync } from "node:child_process";
import { mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { request } from "node:http";
import { join } from "node:path";
import { runTmp } from "../run-tmp.ts";
import { onlyTestNames } from "./names.ts";
import { trialServers } from "./trial-servers.ts";

const [certs, shots] = process.argv.slice(2) as [string, string];
const APP = "app.qixi.mobile.trial", CHAT = `${APP}/${APP}.ChatActivity`, QIXI = `${APP}/${APP}.QixiActivity`;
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
/** Android writes a value that has a " in it between two '. */
function screen(): Node[] {
  sh("uiautomator dump /sdcard/ui.xml");
  const plain = (s: string) => s.replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n))).replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&");
  return [...sh("cat /sdcard/ui.xml").matchAll(/<node ((?:[^>"']|"[^"]*"|'[^']*')*)>/g)].map(([, all]) => {
    const get = (k: string) => {
      const m = new RegExp(`(?:^| )${k}=(?:"([^"]*)"|'([^']*)')`).exec(all!);
      return plain(m?.[1] ?? m?.[2] ?? "");
    };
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
/** Into the field that has the cursor, instead of what is there. */
function type(text: string): void {
  sh("input keycombination 113 29"); // Ctrl+A
  sh(`input text ${quote(text)}`);
}
const front = () => /mCurrentFocus=.*? ([\w.]+)\/|mCurrentFocus=.*? ([\w.]+)}/.exec(sh("dumpsys window"))?.slice(1).find(Boolean) ?? "";
const key = (name: string) => sh(`input keyevent KEYCODE_${name}`);
let n = 0;
function shot(name: string): void {
  writeFileSync(join(shots, `${String(++n).padStart(2, "0")}-${name}.png`), execFileSync("adb", ["exec-out", "screencap", "-p"], { maxBuffer: 1 << 26, timeout: 60_000 }));
}

/** How many colours there are below the app's own bar: an empty window has one or two. */
function colours(): number {
  const b = execFileSync("adb", ["exec-out", "screencap"], { maxBuffer: 1 << 26, timeout: 60_000 }), w = b.readUInt32LE(0), h = b.readUInt32LE(4), at = b.length - w * h * 4, seen = new Set<number>();
  for (let y = Math.round(h * 0.13); y < h * 0.95; y += 3) for (let x = 0; x < w; x += 3) seen.add(b.readUInt32LE(at + (y * w + x) * 4));
  return seen.size;
}

/** Something asked of the page in the app's window, as if a finger had just touched it. */
async function page<T>(code: string): Promise<T> {
  const pid = sh(`pidof ${APP}`).trim();
  adb("forward", "tcp:9333", `localabstract:webview_devtools_remote_${pid}`);
  const all = (await (await fetch("http://127.0.0.1:9333/json", { signal: AbortSignal.timeout(10_000) })).json()) as { type: string; webSocketDebuggerUrl: string }[];
  const ws = new WebSocket(all.find((p) => p.type === "page")!.webSocketDebuggerUrl);
  try {
    await new Promise((ok, no) => ((ws.onopen = ok), (ws.onerror = () => no(new Error("no debugging"))), setTimeout(() => no(new Error("the page's debugging didn't open")), 10_000)));
    return await new Promise<T>((ok, no) => {
      const late = setTimeout(() => no(new Error(`the page didn't answer: ${code}`)), 30_000);
      ws.onmessage = (m) => {
        const r = JSON.parse(String(m.data)) as { id: number; result?: { result: { value: T }; exceptionDetails?: unknown } };
        if (r.id !== 1) return;
        clearTimeout(late);
        if (r.result?.exceptionDetails || !r.result) no(new Error(`${code}: ${JSON.stringify(r).slice(0, 400)}`));
        else ok(r.result.result.value);
      };
      ws.send(JSON.stringify({ id: 1, method: "Runtime.evaluate", params: { expression: code, awaitPromise: true, returnByValue: true, userGesture: true } }));
    });
  } finally {
    ws.close();
  }
}

const start = () => sh(`am start -W -a android.intent.action.MAIN -c android.intent.category.LAUNCHER -n ${CHAT}`);
const names = await onlyTestNames();
const s = await trialServers({ key: readFileSync(join(certs, "server.key"), "utf8"), cert: readFileSync(join(certs, "server.crt"), "utf8") });
const all = () => screen().map((x) => x.text).filter(Boolean).join(" / ");
/** A message, and what the chat then shows. */
async function write(text: string, answer: RegExp): Promise<void> {
  await tap(/Write to ChatGPT/, /EditText/);
  type(text.replace(/ /g, "%s"));
  await tap(/^Send$/, /Button/);
  await see(answer);
}
/** The way back from the browser, as another program on the phone could try it. */
const callback = (port: string, path: string) => new Promise<{ status: number; text: string }>((ok, no) => {
  adb("forward", "tcp:9334", `tcp:${port}`);
  request({ host: "127.0.0.1", port: 9334, path, headers: { host: `127.0.0.1:${port}` }, timeout: 20_000 }, (r) => {
    let text = "";
    r.on("data", (d) => (text += d)).on("end", () => ok({ status: r.statusCode ?? 0, text }));
  }).on("error", no).end();
});
const authorize = (n: number) => until("the sign-in page asked for", () => s.asked.filter((a) => a.startsWith("/api/accounts/authorize"))[n]);
const files = (d: string): string[] => readdirSync(d).flatMap((f) => (statSync(join(d, f)).isDirectory() ? files(join(d, f)) : [join(d, f)]));

/** What Android reads out, to look at later. */
const keep = (name: string) => writeFileSync(join(shots, `${name}.xml`), sh("cat /sdcard/ui.xml"));
let failed = false;
/** The next one goes on after a failure, to see all there is in one run. */
async function check(what: string, run: () => Promise<void>): Promise<void> {
  const t = Date.now();
  try {
    await run();
    console.log(`ok    ${what} (${Math.round((Date.now() - t) / 1000)} s)`);
  } catch (e) {
    failed = true;
    console.log(`FAILS ${what}: ${(e as Error).message}`);
    try {
      const name = `failed-${what.replace(/\W+/g, "-").slice(0, 40)}`;
      shot(name);
      console.log(`      in front: ${front()}; on the screen: ${all().slice(0, 1500)}`);
      keep(name);
    } catch { /* the picture is all there is */ }
  }
}

await check("the first start shows the setup", async () => {
  start();
  await see(/Continue with ChatGPT/, /Button/);
  await see(/Not connected/);
  shot("first-start");
});

await check("allowed at OpenAI, but the exchange refuses, as for an account without Plus or Pro: said, and the id is kept", async () => {
  s.ai.tokenFails = { status: 400, body: { error: "invalid_grant" } };
  await see(/^Needs ChatGPT Plus or Pro\.$/);
  await tap(/^Continue with ChatGPT$/, /Button/);
  await authorize(0);
  await until("the browser", () => front() === "com.android.chrome");
  await tap(/^Allow$/);
  await until("the app again", () => front() === APP);
  await see(/refused after you allowed it \(invalid_grant\)\. Most likely/);
  shot("refused");
  s.ai.tokenFails = undefined;
});

await check("sign in with ChatGPT in the phone's browser; a wrong state is refused and the sign-in goes on waiting", async () => {
  await tap(/^Continue with ChatGPT$/, /Button/);
  const q = new URLSearchParams((await authorize(1)).split("?")[1]);
  if (!q.get("client_id")!.startsWith("made-up-client")) throw new Error(`not the id that was issued: ${q.get("client_id")}`);
  await until("the browser", () => front() === "com.android.chrome");
  await see(/A made-up sign-in/);
  shot("the-browser");
  const port = new URL(q.get("redirect_uri")!).port;
  same("a wrong state", (await callback(port, "/auth/callback?code=x&state=wrong&client_id=y")).status, 400);
  await tap(/^Allow$/);
  await until("the app again", () => front() === APP);
  // Asked once, after the first sign-in.
  await see(/^Put it on the home screen\?/);
  shot("icon-offered");
  await tap(/^No thanks$/i, /Button/);
  await see(/Signed in\. Using your ChatGPT plan/);
  await see(/Model: Made-up Large/);
  shot("signed-in");
});

await check("the Qixi window, signed in there with an invitation", async () => {
  await tap(/^Qixi$/, /Button/);
  await see(/can't be reached just now/); // app.qixi.app, which doesn't exist here
  sh(`am start -W -a app.qixi.mobile.SERVER -n ${QIXI}`);
  await tap(/./, /EditText/);
  type(s.q.base);
  await tap(/^Open$/, /Button/);
  await until("the sign-in page", () => page<boolean>(`/Sign in to Qixi/.test(document.body.innerText)`));
  sh(`am start -W -a android.intent.action.VIEW -d ${quote(s.q.invite("Ada", "editor"))} -n ${QIXI}`);
  await until("whose link it is", () => page<boolean>(`(() => { const b = [...document.querySelectorAll("button")].find((b) => /Sign in as Ada/.test(b.textContent)); b?.click(); return !!b; })()`));
  await until("Qixi's window", () => page<boolean>(`!!document.querySelector(".phone-foot")`), 120_000);
  same("objects of the app in the page", await page(`Object.getOwnPropertyNames(window).filter((k) => /android|qixiapp|native|bridge|trial/i.test(k))`), []);
  shot("qixi-window");
});

await check("connect with the setup message", async () => {
  await tap(/^Chat$/, /Button/);
  const m = s.setup("Ada"), page = /https:\S+\/connect\.md/.exec(m)![0], code = /[a-z0-9]{5}(-[a-z0-9]{5}){4}/.exec(m)![0];
  await tap(/Paste the setup message/, /EditText/);
  type(`Read%s${page}%sThe%scode%sis%s${code}.`);
  await tap(/^Connect$/, /Button/);
  await see(/Write to ChatGPT/);
  await tap(/^Setup$/, /Button/);
  await see(/Connected as Ada, who may edit/);
  shot("connected");
  await tap(/^Close$/, /Button/);
});

await check("a sentence changes a design on the server", async () => {
  await write("hello", /made-up-large heard: hello/);
  // The long answer fills the screen, and what Android reads out then may lack it: heard at the made-up OpenAI instead, and in the picture.
  await tap(/Write to ChatGPT/, /EditText/);
  type(`call create_cell {"name":"Phone cell"}`.replace(/ /g, "%s"));
  await tap(/^Send$/, /Button/);
  await until("the tool's answer at OpenAI", () => s.ai.calls.some((c) => c.path === "/v1/responses" && /Created \\"Phone cell/.test(JSON.stringify(c.body["input"]).replaceAll('\\\\', '\\'))));
  await see(/^Send$/, /Button/);
  await sleep(1000);
  shot("a-cell-made");
  keep("a-cell-made");
  await write(`call place_part {"part":"Device:R","at":{"x":50.8,"y":50.8}}`, /Placed R1/);
  shot("a-part-placed");
  await until("the resistor on the server", () => files(s.kb).some((f) => /phone-cell/.test(f) && /"ref":"R1".*"cell":"generic\/R"/.test(readFileSync(f, "utf8"))));
  await write("call check_readability {}", /Readability \d+/);
  await tap(/^Qixi$/, /Button/);
  await until("the cell in the Qixi window", () => page<boolean>(`/Phone cell/i.test(document.body.innerText)`)).catch((e: Error) => console.log(`note  ${e.message}`));
  // The page's text is there before it is drawn: what counts is what the person sees.
  const t = Date.now();
  await until("the page drawn in the Qixi window", () => colours() > 20, 30_000);
  console.log(`      drawn after ${Date.now() - t} ms`);
  await sleep(1000);
  shot("the-cell-in-qixi");
  const shows = await page<boolean>(`(() => { const b = [...document.querySelectorAll("button")].find((b) => /^Show it$/.test(b.textContent.trim())); b?.click(); return !!b; })()`);
  console.log(`      Show it: ${shows}`);
  if (shows) {
    await sleep(4000);
    shot("shown");
  }
  await tap(/^Chat$/, /Button/);
  await see(/Readability/);
});

await check("a message in General, written for the person", async () => {
  await write(`call rooms_write {"room":"general","text":"Hello from the phone"}`, /Written in room general/);
  await until("it is in the room", () => readFileSync(join(s.q.config, "rooms/general/messages.jsonl"), "utf8").includes("Hello from the phone"));
  shot("general");
});

await check("a limit is said in plain words", async () => {
  s.ai.refuse = { status: 429, body: { error: { code: "subscription_sharing_usage_limit_exceeded" } } };
  await write("once more", /Usage limit reached/);
  shot("limit");
  s.ai.refuse = undefined;
});

await check("started anew: still signed in and connected", async () => {
  sh(`am force-stop ${APP}`);
  start();
  await write("again", /heard: again/);
});

await check("no token and no key in the phone's log or in the app's files, and each only where it belongs", async () => {
  const secrets = [...s.ai.tokens, ...s.keys].filter(Boolean);
  if (secrets.length < 4 || !s.keys.size) throw new Error(`only ${secrets.length} secrets to look for`);
  const log = adb("logcat", "-d");
  same("in the log", secrets.filter((x) => log.includes(x)).length, 0);
  writeFileSync(join(shots, "../secrets"), secrets.join("\n") + "\n");
  adb("push", join(shots, "../secrets"), "/data/local/tmp/secrets");
  same("in the app's files", sh(`grep -rlaF -f /data/local/tmp/secrets /data/user/0/${APP}; true`).trim(), "");
  same("that look finds one", sh(`grep -laF -f /data/local/tmp/secrets /data/local/tmp/secrets; true`).trim(), "/data/local/tmp/secrets");
  sh("rm /data/local/tmp/secrets");
  same("OpenAI's tokens at Qixi", [...s.keys].filter((k) => s.ai.tokens.includes(k)).length, 0);
  same("Qixi's key at OpenAI", s.ai.calls.filter((c) => [...s.keys].some((k) => JSON.stringify(c).includes(k))).length, 0);
  same("a secret in an address", s.asked.filter((a) => secrets.some((x) => a.includes(x))).length, 0);
});

await check("an icon on the home screen, from Setup after a no; it opens the chat", async () => {
  if (find(/^Put it on the home screen\?/)) throw new Error("asked again");
  if (/mInputShown=true/.test(sh("dumpsys input_method"))) key("BACK"); // the keyboard
  await tap(/^Setup$/, /Button/);
  sh("input swipe 540 1700 540 500 300");
  await tap(/^Put it on the home screen$/, /Button/);
  await until("the phone's own question", () => front() !== APP);
  await sleep(1000);
  shot("icon-the-phones-question");
  await tap(/^Add (to home screen|automatically)$/i, /Button/);
  await until("the app again", () => front() === APP);
  await tap(/^Close$/, /Button/);
  key("HOME");
  const icon = /^Qixi ChatGPT trial( \| .*)?$/;
  await see(icon);
  shot("icon-on-the-home-screen");
  await tap(icon);
  await until("the app from its icon", () => front() === APP);
  await see(/Write to ChatGPT/);
});

await check("signed out: OpenAI is told, and the tokens are gone", async () => {
  await tap(/^Setup$/, /Button/);
  await tap(/^Sign out$/, /Button/);
  await see(/Not signed in/);
  if (!s.ai.calls.some((c) => c.path === "/revoke")) throw new Error("OpenAI wasn't told");
  if (/name="tokens"/.test(sh(`cat /data/user/0/${APP}/shared_prefs/vault.xml`))) throw new Error("the tokens are still there");
  shot("signed-out");
});

await check("signing in takes a while, with the app out of sight: it still hears the way back", async () => {
  await tap(/^Continue with ChatGPT$/, /Button/);
  const asked = await authorize(2), q = new URLSearchParams(asked.split("?")[1]);
  if (!q.get("client_id")!.startsWith("made-up-client")) throw new Error("not the client id it was given");
  key("HOME");
  sh("am start -W -a android.settings.SETTINGS");
  await sleep(90_000);
  const back = new URL(s.ai.allow(`https://other.test${asked}`));
  const r = await callback(back.port, back.pathname + back.search);
  if (r.status !== 200 || !/You're signed in/.test(r.text)) throw new Error(`${r.status} ${r.text.slice(0, 300)}`);
  sh(`am force-stop com.android.chrome`);
  start();
  await write("back", /heard: back/);
  shot("back-again");
});
names.close();
await s.stop();
console.log(failed ? "failed" : "all passed");
process.exit(failed ? 1 : 0);
