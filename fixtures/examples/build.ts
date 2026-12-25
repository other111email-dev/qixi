/**
 * Builds what the examples ship already built (Q0062), through the session's own code.write and code.build, in a
 * throwaway knowledge base: fixtures/examples/<id>/program.json (summary, build record) and built/ (.hex, .elf).
 * Needs the Arduino AVR core; the results are committed, so nobody else does.
 *
 *   node fixtures/examples/build.ts
 */
import { cpSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { type CodeJson, connectSession } from "../../packages/core/src/index.ts";
import { serve } from "../../packages/server/src/index.ts";

const ID = "knob-dimmer", PROGRAM = "knob-dimmer";
const here = join(import.meta.dirname, ID);
const SUMMARY = `Reads the knob on A0 (0 to 1023), scales it to 0 to 255, and sets the PWM duty of D9 to it, so the LED gets brighter as the knob is turned up. It does this about 20 times a second and sends each duty over serial at 115200 baud. D7 is set as an output for a buzzer that isn't wired yet; nothing drives it.`;

const tmp = ["kb", "cfg", "cache"].map((n) => mkdtempSync(join(tmpdir(), `qixi-example-${n}-`)));
process.env["ZHINU_KB"] = tmp[0];
process.env["ZHINU_CONFIG_DIR"] = tmp[1];
process.env["ZHINU_CACHE_DIR"] = tmp[2];
// From nothing: what an earlier run left isn't copied into the cell it builds from.
rmSync(join(here, "program.json"), { force: true });
rmSync(join(here, "built"), { recursive: true, force: true });

const http = await serve(0, {});
const s = await connectSession(`ws://127.0.0.1:${(http.address() as AddressInfo).port}/rpc`, { kind: "agent", id: "examples-build", model: "claude-opus-5-6", provider: "anthropic (cloud)", onBehalfOf: "Ben" }, WebSocket as never);
const { designId } = await s.call("examples.add", { id: ID });
await s.call("cell.open", { id: designId });
await s.call("code.write", { program: PROGRAM, summary: SUMMARY });
const p = await s.call("code.build", { program: PROGRAM });
if (p.buildState !== "current") throw new Error(`Not built: ${JSON.stringify(p.code.build?.problems)}`);
const dir = join(tmp[0]!, "projects", ID, ID, "views/code", PROGRAM);
const { summary, build } = JSON.parse(readFileSync(join(dir, "code.json"), "utf8")) as CodeJson;
writeFileSync(join(here, "program.json"), `${JSON.stringify({ summary, build }, null, 2)}\n`);
cpSync(join(dir, "build"), join(here, "built"), { recursive: true });
// The build leaves this computer's folders out of the debug information (build.ts): said here if that ever changes.
for (const f of readdirSync(join(here, "built"))) if (readFileSync(join(here, "built", f), "latin1").includes(homedir())) throw new Error(`${f} names this computer's home folder: don't commit it`);
console.log(p.pins.map((x) => `${x.pin} ${x.use} ${x.verdict}${x.why ? ` (${x.why})` : ""}`).join("\n"));
s.close();
http.close();
for (const d of tmp) rmSync(d, { recursive: true, force: true });
process.exit(0);
