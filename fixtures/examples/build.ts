/**
 * Builds what the examples ship already built (Q0062), through the session's own code.write and code.build, in a
 * throwaway knowledge base: fixtures/examples/<id>/program.json (summary, build record) and built/ (.hex, .elf).
 * Needs the Arduino AVR core (pico-button: Arduino's Mbed OS RP2040 core); the results are committed, so nobody else does.
 *
 *   node fixtures/examples/build.ts [blink | knob-dimmer | knob-servo | knob-arm | knob-motor | thermometer | distance-meter | room-climate | display | oled | pico-button]
 *
 * The knob servo and the knob arm ship their summary only: a build of them holds parts of Arduino's Servo library (D0532).
 *
 *   node fixtures/examples/build.ts <id> --out <folder>     any of them, into <folder>/program.json and <folder>/built/, and
 * nothing here is changed: how a server's install builds, on that server, what ships without a build (Q0113).
 */
import { createHash } from "node:crypto";
import { cpSync, existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { type CodeJson, connectSession } from "../../packages/core/src/index.ts";
import { serve } from "../../packages/server/src/index.ts";

const at = process.argv.indexOf("--out"), OUT = at > 0 ? process.argv[at + 1] : undefined;
if (at > 0 && !OUT) throw new Error("--out needs a folder");
const ID = (at === 2 ? undefined : process.argv[2]) ?? "knob-dimmer", PROGRAM = ID, SHIPS = !!OUT || !["knob-servo", "knob-arm"].includes(ID);
const here = OUT ?? join(import.meta.dirname, ID);
const SUMMARIES: Record<string, string> = {
  "blink": `Switches the LED on D9 on for half a second and off for half a second, for as long as it runs. It does nothing else.`,
  "knob-motor": `Reads the knob on A0 about 50 times a second. D9 holds the driver's AIN1 high, and D10 gives AIN2 a PWM: while AIN2 is low the motor is driven, while it is high the motor is braked, so it turns faster the more of the time it is low. With the knob at one end the motor stands, at the other it is driven all the time. When the part of the time changes by 5 of 255 or more, it is sent over serial at 9600 baud.`,
  "thermometer": `Reads the TMP36 on A0 twice a second, turns its voltage into degrees (0.5 V at 0 °C, 10 mV for each degree) and sends them over serial at 9600 baud. Above 30 °C the Uno's own LED (D13) is on.`,
  "distance-meter": `About ten times a second it sends the HC-SR04 a trigger pulse of 10 microseconds on D9 and measures how long the echo on D10 stays high. That time divided by 58 is the distance in centimetres, sent over serial at 9600 baud; with no echo within 30 ms it sends "nothing".`,
  "room-climate": `Every 2.1 seconds it asks the DHT22 on D2 for a reading: it pulls the line low for 1.2 ms, lets go, and times the 40 bits of the answer without a library. It sends temperature and humidity over serial at 9600 baud, or "no answer" when a bit didn't come or the checksum is wrong.`,
  "display": `Sets up the 16x2 character display with four data lines (RS on D12, E on D11, D4 to D7 on D5 to D2), without a library, and gives it a heart of its own as a character. The first line says "Hello, Qixi" with the heart; the second is written five times a second and says how many seconds the program has run, its last two digits.`,
  "oled": `Sets up the SSD1306 OLED (128x64 dots, address 0x3C) over I2C at 400 kHz with the chip's own hardware, without a library. Then it writes the whole picture again and again, with a pause of 0.1 s between: a frame, a diagonal from the top left corner, and a square of 16x16 dots that starts at column 70, moves 5 to the right each time and starts over at 100.`,
  "pico-button": `Looks at the button on GP2 about 100 times a second, with the Pico's own pull-up, so a press reads low. While it is down the LED on GP16 is on. Each new press is counted and sent over serial as "press 1", "press 2" and so on.`,
  "knob-arm": `Reads the knob on A0 about 50 times a second and sends the servo on D9 a pulse of 900 to 2100 microseconds, which this servo takes as 0 to 120 degrees. When the pulse has changed by 30 microseconds (3 degrees) or more, the angle asked for is sent over serial at 115200 baud. The program knows only what it asks for: whether the arm gets there it can't tell.`,
  "knob-servo": `Reads the knob on A0 about 50 times a second and sends the servo on D9 to that part of 0 to 180 degrees. When the angle asked for has changed by 3 degrees or more, the buzzer on D8 plays a note for 0.4 seconds, from 262 Hz at 0 degrees to 1047 Hz at 180, and the angle is sent over serial at 115200 baud. At the start it beeps once: a 1 kHz square wave for 60 ms, made by switching the pin by hand.`,
  "knob-dimmer": `Reads the knob on A0 (0 to 1023), scales it to 0 to 255, and sets the PWM duty of D9 to it, so the LED gets brighter as the knob is turned up. It does this about 20 times a second and sends each duty over serial at 115200 baud. D7 is set as an output for a buzzer that isn't wired yet; nothing drives it.`,
};

const tmp = ["kb", "cfg", "cache"].map((n) => mkdtempSync(join(tmpdir(), `qixi-example-${n}-`)));
process.env["ZHINU_KB"] = tmp[0];
process.env["ZHINU_CONFIG_DIR"] = tmp[1];
process.env["ZHINU_CACHE_DIR"] = tmp[2];
// From nothing: what an earlier run left isn't copied into the cell it builds from.
if (!OUT) {
  rmSync(join(here, "program.json"), { force: true });
  rmSync(join(here, "built"), { recursive: true, force: true });
}

const http = await serve(0, {});
const s = await connectSession(`ws://127.0.0.1:${(http.address() as AddressInfo).port}/rpc`, { kind: "agent", id: "examples-build", model: "claude-opus-5-6", provider: "anthropic (cloud)", onBehalfOf: "Ben" }, WebSocket as never);
const { designId } = await s.call("examples.add", { id: ID });
await s.call("cell.open", { id: designId });
// The summary that ships came with the cell.
if (!OUT) await s.call("code.write", { program: PROGRAM, summary: SUMMARIES[ID]! });
// One made of several parts has a folder of its own (Qixi Q0577).
const dir = join(tmp[0]!, "projects", ...(existsSync(join(tmp[0]!, "projects", ID)) ? [ID] : []), `${ID}.cell`, "views/code", PROGRAM);
const record = () => JSON.parse(readFileSync(join(dir, "code.json"), "utf8")) as CodeJson;
if (SHIPS) {
  const p = await s.call("code.build", { program: PROGRAM });
  if (p.buildState !== "current") throw new Error(`Not built: ${JSON.stringify(p.code.build?.problems)}`);
  cpSync(join(dir, "build"), join(here, "built"), { recursive: true });
  // The compiler ends a .hex's lines with CRLF; git checks text out with LF (.gitattributes), and the hash below is of that.
  for (const f of readdirSync(join(here, "built")).filter((x) => x.endsWith(".hex"))) writeFileSync(join(here, "built", f), readFileSync(join(here, "built", f), "utf8").replace(/\r\n/g, "\n"));
  // The build leaves this computer's folders out of the debug information (build.ts): said here if that ever changes.
  if (!OUT) for (const f of readdirSync(join(here, "built"))) if (readFileSync(join(here, "built", f), "latin1").includes(homedir())) throw new Error(`${f} names this computer's home folder: don't commit it`);
  console.log(p.pins.map((x) => `${x.pin} ${x.use} ${x.verdict}${x.why ? ` (${x.why})` : ""}`).join("\n"));
}
const { summary, build } = record();
/** What is built goes with this record and no other (examples.test.ts). */
const built = SHIPS ? Object.fromEntries(readdirSync(join(here, "built")).sort().map((f) => [f, createHash("sha256").update(readFileSync(join(here, "built", f))).digest("hex")])) : undefined;
writeFileSync(join(here, "program.json"), `${JSON.stringify({ summary, ...(SHIPS ? { build, built } : {}) }, null, 2)}\n`);
s.close();
http.close();
for (const d of tmp) rmSync(d, { recursive: true, force: true });
process.exit(0);
