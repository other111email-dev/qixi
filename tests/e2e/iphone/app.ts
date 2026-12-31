/**
 * The iPhone app (Q0310; apps/iphone) and Safari in an iPhone simulator, over a throwaway Qixi server as a phone reaches one
 * (qixi/behind-proxy.ts) and a made-up Google. For .github/workflows/iphone.yml, on a Mac: it needs `xcrun simctl`, the names
 * qixi.test, other.test and app.qixi.app led to this machine, and a certificate that the simulator trusts.
 *
 *   node tests/e2e/iphone/app.ts <certificate folder> <folder for pictures> <the simulator's id> <Xcode's build folder>
 *
 * What is tapped and seen is in apps/iphone/uitests, which runs in the simulator. It asks this program, at 127.0.0.1, for
 * what only this side can do: links, pictures, the server away. No real iPhone, no real Google, no Apple account.
 */
import { execFileSync, spawn } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { join } from "node:path";
import { GOOGLE_APP, standInServices } from "../../../packages/server/src/access/stand-in-services.ts";
import { selfSignedCert } from "../../../packages/server/src/lan.ts";
import { behindProxy } from "../qixi/behind-proxy.ts";
import { runTmp } from "../run-tmp.ts";

const [certs, shots, phone, built] = process.argv.slice(2) as [string, string, string, string];
const PORT = 7443, ASK = 7460, REPO = join(import.meta.dirname, "../../..");
mkdirSync(shots, { recursive: true });
runTmp();
const simctl = (...a: string[]) => execFileSync("xcrun", ["simctl", ...a], { encoding: "utf8", timeout: 120_000 });

const there = await standInServices();
const tls = { key: readFileSync(join(certs, "server.key"), "utf8"), cert: readFileSync(join(certs, "server.crt"), "utf8") };
/** Instead of Qixi's first page: one that asks for the microphone at a touch, and says what came of it. */
let mic = false;
const MIC = `<!doctype html><meta name="viewport" content="width=device-width"><title>Microphone</title><button style="font-size:30px" id="b">Ask for the microphone</button><p id="p">nothing yet</p>
<script>b.onclick = async () => { try { const s = await navigator.mediaDevices.getUserMedia({ audio: true }); p.textContent = "answer: given, " + s.getAudioTracks().length; s.getTracks().forEach((t) => t.stop()); } catch (e) { p.textContent = "answer: " + e.name; } };</script>`;
const q = await behindProxy(PORT, { B51_ENDPOINTS: JSON.stringify(there.endpoints) }, "tests/e2e/qixi/sign-in-with-server.ts", {
  tls,
  answer: (req, res) => {
    if (!mic || req.url !== "/") return false;
    res.writeHead(200, { "content-type": "text/html" }).end(MIC);
    return true;
  },
});
q.people(["sign-in-with", "google"], `${GOOGLE_APP.id}\n${GOOGLE_APP.secret}\n`);
/** The browser's name with which each host was asked for a page, and each code that was given to one. */
const names = new Set<string>(), given: string[] = [];
q.front.on("request", (r: IncomingMessage) => {
  names.add(String(r.headers["user-agent"]));
  if (r.url?.startsWith("/sign-in/app-back")) given.push(String(r.headers.host));
});

let n = 0;
const file = (name: string, end: string) => join(shots, `${String(++n).padStart(2, "0")}-${name.replace(/[^\w-]+/g, "-").slice(0, 60)}.${end}`);
/** What the checks may ask for. The answer is a word or a link. */
const does: Record<string, (q: URLSearchParams, body: string) => string | Promise<string>> = {
  "/base": () => q.base,
  "/invite": (p) => q.invite(p.get("name")!, "editor"),
  "/picture": (p) => (simctl("io", phone, "screenshot", file(p.get("name")!, "png")), "ok"),
  /** What a screen reader finds, where a check didn't. */
  "/tree": (p, body) => (writeFileSync(file(p.get("name")!, "txt"), body), "ok"),
  "/say": (p) => (console.log(`      ${p.get("words")}`), "ok"),
  "/safari": (p) => (simctl("openurl", phone, p.get("url")!), "ok"),
  "/dark": (p) => (simctl("ui", phone, "appearance", p.get("on") === "1" ? "dark" : "light"), "ok"),
  "/given": () => given.join(" "),
  "/names": () => [...names].join("\n"),
  "/mic": (p) => ((mic = p.get("on") === "1"), "ok"),
  "/away": async () => {
    const closed = new Promise((ok) => q.front.close(ok));
    q.front.closeAllConnections();
    await Promise.race([closed, new Promise((ok) => setTimeout(ok, 3000))]);
    return "ok";
  },
  "/back": () => new Promise((ok) => q.front.listen(PORT + 1, "127.0.0.1", () => ok("ok"))),
  "/certificate": (p) => {
    q.front.setSecureContext(p.get("right") === "1" ? tls : selfSignedCert(["qixi.test"], ["127.0.0.1"]));
    q.front.closeAllConnections();
    return "ok";
  },
};
const asks = createServer((req: IncomingMessage, res: ServerResponse) => void (async () => {
  const u = new URL(req.url!, "http://127.0.0.1"), what = does[u.pathname];
  let body = "";
  for await (const c of req) body += c;
  try {
    if (!what) throw new Error(`nothing is called ${u.pathname}`);
    res.writeHead(200, { "content-type": "text/plain; charset=utf-8" }).end(await what(u.searchParams, body));
  } catch (e) {
    console.log(`      ${u.pathname}: ${(e as Error).message}`);
    res.writeHead(500).end((e as Error).message);
  }
})());
await new Promise<void>((ok) => asks.listen(ASK, "127.0.0.1", ok));

const run = spawn("xcodebuild", ["test-without-building", "-project", "apps/iphone/Qixi.xcodeproj", "-scheme", "Qixi", "-destination", `id=${phone}`, "-derivedDataPath", built, "-resultBundlePath", join(built, "checks.xcresult"), "-parallel-testing-enabled", "NO"],
  { cwd: REPO, env: { ...process.env, TEST_RUNNER_QIXI_ASK: `http://127.0.0.1:${ASK}` }, stdio: ["ignore", "pipe", "inherit"] });
// Xcode says very much: a line for each check, what failed, and the end.
let rest = "", log = "";
run.stdout.on("data", (d) => {
  log += d;
  const lines = (rest + d).split("\n");
  rest = lines.pop()!;
  for (const l of lines) if (/Test Case .*(passed|failed)|error:|Executed \d+ tests?|TEST .*(SUCCEEDED|FAILED)/i.test(l)) console.log(l);
});
const code = await new Promise<number>((ok) => run.on("close", (c) => ok(c ?? 1)));
writeFileSync(join(shots, "xcodebuild.log"), log);
console.log(`Browser names seen:\n${[...names].join("\n")}`);
const passed = Number(/Executed (\d+) tests?, with (?:\d+ tests? skipped and )?0 failures/.exec(log)?.[1] ?? 0);
if (code === 0 && !passed) console.log("No check ran");
asks.close();
there.close();
await q.stop();
process.exit(code || (passed ? 0 : 1));
