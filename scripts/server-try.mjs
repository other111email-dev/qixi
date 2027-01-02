#!/usr/bin/env node
/**
 * server-try.mjs: a look through an installed Qixi server as a browser behind its proxy would (Q0064), for the throwaway
 * machines of .github/workflows/arm.yml and public-server.yml. Signs in with a one-time link, simulates, runs a contained Python script and
 * opens a STEP file, and prints what answered. It writes into the server's knowledge base: never point it at one in use.
 *
 *   node scripts/server-try.mjs <port, or https://<name>> <the link that `qixi-server invite … --as owner` printed> [--want-own-programs] [--want-arduino] [--want-esp32]
 *
 * A port: this machine's own, with what a proxy adds made up. https://<name>: through the real proxy, from anywhere
 * (NODE_EXTRA_CA_CERTS=<file> when it made its certificate itself).
 *
 * --in=<knowledge base>: in that one of a server with several (Q0112): its addresses are below /k/<it>/.
 * --want-no-simulations: fail unless this server refuses to simulate and says why (its sandbox was made not to work).
 * --want-own-programs: fail unless simulations use Qixi's own ngspice and Niulang its native engine.
 * --want-arduino: fail unless a sketch with Arduino's Servo library and one for a Pico are built by the service, in its
 *   sandbox, and the example Knob arm comes built and runs (Q0113).
 * --want-esp32: fail unless the toy car's program is built for an ESP32-CAM, twice (Q0500: after `qixi-server arduino --esp32`).
 */
import { readFileSync } from "node:fs";
import { request } from "node:http";
import { request as secure } from "node:https";
import { createRequire } from "node:module";
import { join } from "node:path";
import { connectSession } from "../packages/core/src/index.ts";

const [where, link, ...wanted] = process.argv.slice(2), want = wanted.includes("--want-own-programs");
if (!where || !link) throw new Error("server-try.mjs <port, or https://<name>> <sign-in link> [--want-own-programs] [--want-arduino] [--want-esp32]");
const below = wanted.filter((x) => x.startsWith("--in=")).map((x) => `/k/${x.slice(5)}`)[0] ?? "";
const root = join(import.meta.dirname, ".."), url = new URL(link), code = url.hash.slice(1);
const outside = where.startsWith("https://"), to = outside ? new URL(where) : undefined;
/** What the proxy adds. */
const proxy = outside ? {} : { host: url.host, "x-forwarded-for": "203.0.113.9", "x-forwarded-proto": "https", "x-forwarded-host": url.host };
const ask = (path, headers, body) => new Promise((ok, no) => {
  const r = (outside ? secure : request)({ host: to?.hostname ?? "127.0.0.1", port: outside ? to.port || 443 : where, path, method: body ? "POST" : "GET", headers: { ...proxy, ...headers } }, (res) => {
    let text = "";
    res.on("data", (d) => (text += d));
    res.on("end", () => ok({ status: res.statusCode, text, cookie: String(res.headers["set-cookie"] ?? "").split(";")[0] }));
  });
  r.on("error", no);
  r.end(body && JSON.stringify(body));
});
const failed = [];
const check = (what, good, seen) => {
  console.log(`${good ? "ok    " : "FAILED"} ${what}: ${typeof seen === "string" ? seen : JSON.stringify(seen)}`);
  if (!good) failed.push(what);
};
const timed = async (what, fn, judge) => {
  const t = performance.now();
  const r = await fn().catch((e) => e);
  const ms = Math.round(performance.now() - t);
  const [good, seen] = r instanceof Error ? [false, r.message] : judge(r);
  check(`${what} (${ms} ms)`, good, seen);
};

const signIn = () => ask("/sign-in", { origin: url.origin, "content-type": "application/json" }, { code });
const { status, cookie } = await signIn();
check("the link signs in", status === 200 && cookie.startsWith("__Host-"), `HTTP ${status}`);
check("the same link a second time doesn't", (await signIn()).cookie === "", "no cookie");
const page = await ask(`${below}/`, { cookie, accept: "text/html" });
check("Zhinü's page", page.status === 200 && page.text.includes("/assets/"), `HTTP ${page.status}, ${page.text.length} characters`);

// The server's own WebSocket package: Node's built-in one doesn't send another Host.
const WS = createRequire(join(root, "packages/server/package.json"))("ws");
const s = await connectSession(outside ? `wss://${to.host}${below}/rpc` : `ws://127.0.0.1:${where}${below}/rpc`, { kind: "human", id: "x" }, class extends WS {
  constructor(at) {
    super(at, { headers: { ...proxy, origin: url.origin, cookie } });
  }
}, 30_000);
await s.call("cell.importNetlist", { name: "server-try", text: "* divider\nV1 in 0 DC 10\nR1 in out 1k\nR2 out 0 1k\n.end\n" }).then((r) => s.call("cell.open", { id: r.designId }));
if (wanted.includes("--want-no-simulations")) {
  const said = await s.call("sim.run", { analysis: { kind: "op" }, record: false }).then((r) => r.run.error ?? "it simulated", (e) => e.message);
  check("without its sandbox the server simulates nothing", /Simulations are off on this server/.test(said), said);
  s.close();
  process.exit(failed.length ? 1 : 0);
}
const ngspice = await s.call("sim.status", { fresh: true });
check("ngspice", ngspice.available && (!want || /-47/.test(ngspice.version ?? "")), `${ngspice.version} ${ngspice.path}`);
await timed("a simulation: 10 V over two equal resistors", () => s.call("sim.run", { analysis: { kind: "op" }, record: false }), ({ run }) => [Math.abs((run.op?.voltages.out ?? 0) - 5) < 1e-6, run.error ?? `${run.simulator}, ${run.op?.voltages.out} V`]);
const reaching = "t\n.include ../schematic/derived/circuit.cir\n.control\nshell cat /var/lib/qixi/config/access.json /etc/qixi/server.env\nshell env\nop\nwrite out.raw\n.endc\n.end\n";
await timed("a simulation's own script runs, and gets neither the sign-in list nor the settings", () => s.call("sim.run", { text: reaching, record: false }), ({ run, log }) => [!run.error && /cat: \/var\/lib\/qixi\/config\/access\.json: No such file/.test(log) && !/"people"|"devices"|QIXI_|ZHINU_/.test(log), run.error ?? (log.match(/^.*cat:.*$/gm) ?? log.slice(-300))]);
await s.call("examples.add", { id: "knob-dimmer" }).then((r) => s.call("cell.open", { id: r.designId }));
// An old ngspice, as Ubuntu 22.04's 36, can't run a part's program, and Qixi says so.
await timed("a simulation with an Arduino's program", () => s.call("sim.run", { analysis: { kind: "op" }, record: false }).catch((e) => ({ run: { error: e.message } })), ({ run }) => [!run.error || (!want && /can't run firmware/.test(run.error)), run.error ? `it does NOT run${want ? "" : ", as expected before Qixi's own ngspice is there"}: ${run.error}` : run.simulator]);
const python = await s.call("python.status", { fresh: true });
check("Python, contained by bubblewrap", python.native.found && python.native.contained === "bubblewrap", python.native);
const script = (text) => () => s.call("python.evaluate", { code: text, engine: "native", data: { x: [0, 1, 2], signals: [{ name: "V(a)", y: [3, 3, 3] }] } });
await timed("a Python script", script('rms(V("a"))'), (r) => [r.ok && r.engine === "native" && Math.abs(r.value - 3) < 1e-6, r]);
await timed("a Python script that reads Qixi's sign-in list gets nothing", script('float(len(open("/var/lib/qixi/config/access.json").read()))'), (r) => [!r.ok, r.error ?? r]);
const found = await s.call("library.search", { query: "LM358", limit: 5 });
check("KiCad's symbols: LM358 is found", found.available && found.hits.some((h) => /LM358/.test(h.libId)), found.hits.map((h) => h.libId));
// As in the installed Qixi (Q0083): nobody has to turn them on.
const { on } = await s.call("features.list", {});
check("Niulang and Motion are on in a new knowledge base", ["niulang", "niulang-motion"].every((x) => on.includes(x)), on);
const lid = readFileSync(join(root, "apps/niulang/test/fixture-kb/products/enclosure-good/views/3d/imported/lid.step"));
await timed("a STEP file opens in Niulang", () => s.call("niulang.step.import", { file: "lid.step", title: "Server try lid", data: lid.toString("base64") }), (r) => [!!r, Object.keys(r)]);
const built = (p) => [p.buildState === "current" && p.code.build?.ok && !/without a fence/.test(p.code.build.tool), p.code.build?.ok ? p.code.build.tool : p.code.build];
if (wanted.includes("--want-esp32")) {
  await s.call("cell.importNetlist", { name: "server-try-car", text: "* no board\nR1 a 0 1k\n.end\n" }).then((r) => s.call("cell.open", { id: r.designId }));
  const source = readFileSync(join(root, "fixtures/firmware/esp32cam-car.ino"), "utf8");
  const car = await s.call("code.write", { program: "server-try-car", target: "esp32cam", files: { "server-try-car.ino": source } });
  await timed("the toy car's program is built for an ESP32-CAM (the core too, the first time)", () => s.call("code.build", { program: "server-try-car" }), built);
  await s.call("code.write", { program: "server-try-car", baseHash: car.sourceHash, files: { "server-try-car.ino": `${source}// changed ${Date.now()}\n` } });
  await timed("and again after a change", () => s.call("code.build", { program: "server-try-car" }), built);
}
if (wanted.includes("--want-arduino")) {
  await s.call("examples.add", { id: "knob-arm" }).then((r) => s.call("cell.open", { id: r.designId }));
  const { programs: [arm], noBuild } = await s.call("code.list", {});
  check("this server can build programs", !noBuild, noBuild ?? "yes");
  check("the example Knob arm comes built", arm?.buildState === "current", arm?.code.build?.tool ?? arm?.buildState);
  const runs = async () => {
    let state = await s.call("live.start", { program: "knob-arm" });
    for (let i = 0; i < 60 && state?.status === "playing" && !(state.reached > 0.3 && state.parts.M1?.servo?.angle !== undefined); i++) {
      await new Promise((r) => setTimeout(r, 500));
      state = (await s.call("live.state", {})).state;
    }
    await s.call("live.do", { do: "stop" });
    return state;
  };
  await timed("Knob arm runs, and its servo knows where it is", runs, (r) => [r?.status === "playing" && r.reached > 0.3 && r.parts.M1?.servo?.angle !== undefined, r?.error ?? { status: r?.status, reached: r?.reached, servo: r?.parts.M1?.servo, assemblies: r?.assemblies?.length }]);
  const source = readFileSync(join(root, "fixtures/firmware/knob-arm.ino"), "utf8");
  await s.call("code.write", { program: "knob-arm", baseHash: arm.sourceHash, files: { "knob-arm.ino": `${source}// changed ${Date.now()}\n` } });
  await timed("a changed sketch with Servo is built", () => s.call("code.build", { program: "knob-arm" }), built);
  await timed("the changed one runs", runs, (r) => [r?.status === "playing" && r.reached > 0.3, r?.error ?? r?.status]);
  await s.call("examples.add", { id: "pico-button" }).then((r) => s.call("cell.open", { id: r.designId }));
  await timed("a Pico's program is built (its core too, the first time)", () => s.call("code.build", { program: "pico-button" }), built);
}
const engine = await s.call("niulang.engine.get", {});
check("Niulang's engine", !engine.problem, engine);
s.close();
console.log(failed.length ? `Failed: ${failed.join("; ")}` : "All of it works.");
process.exit(failed.length ? 1 : 0);
