/**
 * The knob dimmer, live, through the session's API (batch 45 B, D0528): starts the example, turns RV1, watches D1 and
 * FILT, stops at line 20, steps, steps back and seeks. Needs a Qixi server of its own:
 *
 *   QIXI_NO_PAGES=1 QIXI_PORT=6210 ZHINU_KB=$(mktemp -d) ZHINU_CONFIG_DIR=$(mktemp -d) node apps/qixi/src/main.ts
 *   node fixtures/firmware/live-demo.mjs [port]
 */
import { readFileSync } from "node:fs";
import { connectSession } from "../../packages/core/src/index.ts";

const port = Number(process.argv[2] ?? 6210);
const c = await connectSession(`ws://127.0.0.1:${port}/rpc`, { kind: "human", id: "demo" }, WebSocket);
const program = "knob-dimmer", file = "knob-dimmer.ino";
let bad = 0;
const say = (what, ok, more = "") => {
  if (!ok) bad++;
  console.log(`${ok ? "ok  " : "BAD "} ${what}${more ? `: ${more}` : ""}`);
};
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const state = async () => (await c.call("live.state", {})).state;
const until = async (ok) => {
  for (let i = 0; i < 400; i++) {
    const s = await state();
    if (s && ok(s)) return s;
    await wait(50);
  }
  throw new Error("waited too long");
};
let events = 0;
c.on("live", () => events++);

await c.call("cell.open", { id: "fixture/knob_dimmer" });
await c.call("code.write", { program, title: "Knob dimmer", files: { [file]: readFileSync(new URL(file, import.meta.url), "utf8") } });
const p = await c.call("code.build", { program });
say("builds", p.buildState === "current", p.code.build.tool);
for (const x of p.pins) console.log(`     ${x.pin} ${x.use} ${x.net ?? "-"} ${x.verdict}${x.why ? ` (${x.why})` : ""}`);

await c.call("live.start", { program });
const a = await until((s) => s.t > 0.4);
await c.call("live.input", { ref: "RV1", input: { kind: "position", value: 0.85 } });
const b = await until((s) => s.t > a.t + 0.4);
const show = (s) => `duty ${s.pins.D9.duty}, light ${s.parts.D1.light}, D1 ${(s.parts.D1.amps * 1000).toFixed(2)} mA, FILT ${s.nets.FILT.toFixed(3)} V`;
say("turning RV1 from 0.2 to 0.85 makes D1 brighter and FILT higher", b.parts.D1.light > a.parts.D1.light && b.nets.FILT > a.nets.FILT + 2, `${show(a)} → ${show(b)}`);
await wait(3000);
const s1 = await state();
console.log(`     speed ${s1.speed} × real time; ${events} states sent`);

await c.call("code.breaks", { program, file, lines: [20] });
const stop = await until((s) => s.status === "paused");
const v = Object.fromEntries(stop.vars.map((x) => [x.name, x.value]));
say("stops at line 20 with raw and duty", stop.at?.line === 20 && v.raw > 860 && v.duty === String(Math.floor((v.raw * 255) / 1023)), `line ${stop.at?.line}, raw ${v.raw}, duty ${v.duty}, t ${stop.t.toFixed(6)}`);
const step = await c.call("live.do", { do: "step" });
say("steps to line 21", step.at?.line === 21);
const back = await c.call("live.do", { do: "back" });
say("steps back to line 20, the same moment", back.at?.line === 20 && back.t === stop.t);
const past = await c.call("live.do", { do: "seek", t: a.t });
say("seeks to before the knob was turned", Math.abs(past.t - a.t) < 1e-3 && past.parts.RV1.position === 0.2 && past.reached >= stop.t, show(past));
const { traces } = await c.call("live.traces", { from: 0, to: stop.t, names: ["FILT", "D9"], points: 600 });
say("waveforms", traces.every((x) => x.t.length > 100), traces.map((x) => `${x.name} ${x.t.length} points`).join(", "));
await c.call("live.do", { do: "stop" });
say("stopped", (await state()) === null);
c.close();
console.log(bad ? `${bad} BAD` : "all ok");
process.exit(bad ? 1 : 0);
