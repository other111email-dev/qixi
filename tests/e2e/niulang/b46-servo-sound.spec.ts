/**
 * A servo and a buzzer in the live run (batch 46 item 7, D0532, D0533): on the breadboard the arm turns to the angle the
 * pulses on its pin give, and the browser sounds the pitch on the buzzer's pin, read here from the audio graph. Off until
 * it is turned on, silent at Pause. A second person watches, and works the run once they are let.
 *
 * The program is fixtures/firmware/servo-tone, committed built. Skips without the Arduino AVR core all the same (see below).
 * Run: cd tests/e2e && ZHINU_SAFE_MEM=4G NIULANG_E2E_PORT=6245 ../../scripts/safe-run.sh npx playwright test -c niulang/playwright.config.ts --workers=1 b46-servo-sound.spec.ts
 * B46_SHOTS=<folder>: also takes the report's pictures. B46_PARTS=<a libraries/shared folder with scripts/hobby-parts built
 * in it>: the same with the library's shapes instead of the plain ones.
 */
import { type ChildProcess, spawn } from "node:child_process";
import { closeSync, copyFileSync, cpSync, readdirSync, mkdirSync, mkdtempSync, openSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, type Page, test } from "@playwright/test";
import { connectSession } from "@zhinu/core";

test.use({ launchOptions: { args: ["--autoplay-policy=user-gesture-required"] } });

type Sound = { playing(): Record<string, number>; analyser?: AnalyserNode };
type W = { __niulangWired: { scene: { arms(): Record<string, number> } }; __qixiSound?: Sound };

const ROOT = join(import.meta.dirname, "../../.."), SHOTS = process.env.B46_SHOTS, PARTS = process.env.B46_PARTS;
const PORT = Number(process.env.NIULANG_E2E_PORT ?? 5203) + 1, URL_ = `http://localhost:${PORT}`;
let server: ChildProcess, dir: string;
test.beforeAll(async () => {
  test.setTimeout(90_000);
  dir = mkdtempSync(join(tmpdir(), "servo-"));
  const { ZHINU_WORKSPACE: _w, ...env } = process.env;
  // Nobody signs in here, so the page is whoever git says (git-user.ts): "Ben" on every machine. Three runs at most, however many cores.
  const who = { GIT_CONFIG_COUNT: "1", GIT_CONFIG_KEY_0: "user.name", GIT_CONFIG_VALUE_0: "Ben", ZHINU_LIVE_RUNS: "3" };
  const out = openSync(join(dir, "server.log"), "w");
  server = spawn("node", ["apps/qixi/src/main.ts"], { cwd: ROOT, env: { ...env, ...who, QIXI_DEV: "1", QIXI_PORT: String(PORT), ZHINU_KB: join(dir, "kb"), ZHINU_CONFIG_DIR: join(dir, "config") }, stdio: ["ignore", out, out], detached: true });
  closeSync(out);
  await expect.poll(() => fetch(`${URL_}/niulang/`).then((r) => r.ok, () => false), { timeout: 60_000 }).toBe(true);
  if (PARTS) for (const e of readdirSync(PARTS, { withFileTypes: true })) if (e.isDirectory()) cpSync(join(PARTS, e.name), join(dir, "kb/libraries/shared", e.name), { recursive: true });
});
/** What the test has got to, and when (s), for a failure's report. */
const steps: string[] = [];
const step = (what: string) => void steps.push(`${performance.now() / 1000 | 0} s ${what}`);
/** A session call, or a new connection, that isn't answered within this is an error with its name (ms): a run answers in 30 s or is ended (live-host.ts). */
const ANSWER_MS = 40_000;
const answered = <T>(what: string, p: Promise<T>): Promise<T> => {
  let t: ReturnType<typeof setTimeout>;
  return Promise.race([p, new Promise<never>((_, no) => { t = setTimeout(() => no(new Error(`${what}: no answer in ${ANSWER_MS / 1000} s`)), ANSWER_MS); })]).finally(() => clearTimeout(t));
};
test.afterEach(({}, info) => {
  if (info.status !== info.expectedStatus) console.log(`server: ${server.exitCode ?? server.signalCode ?? "running"}\nsteps: ${steps.join("; ")}\n${readFileSync(join(dir, "server.log"), "utf8").slice(-3000)}`);
});
test.afterAll(async () => {
  try { process.kill(-server.pid!, "SIGTERM"); } catch { /* it has ended */ }
  await expect.poll(() => fetch(URL_).then(() => true, () => false), { timeout: 20_000 }).toBe(false);
  rmSync(dir, { recursive: true, force: true });
});

const arm = (page: Page) => page.evaluate(() => (window as unknown as W).__niulangWired.scene.arms()["M1"]!);
/** The strongest frequency that leaves the page, from the samples after the volume; 0: silence. */
const heard = (page: Page) => page.evaluate(() => {
  const a = (window as unknown as W).__qixiSound?.analyser;
  if (!a) return 0;
  const wave = new Float32Array(a.fftSize);
  a.getFloatTimeDomainData(wave);
  if (Math.max(...wave.map(Math.abs)) < 1e-3) return 0;
  const bins = new Float32Array(a.frequencyBinCount);
  a.getFloatFrequencyData(bins);
  return (bins.indexOf(Math.max(...bins)) * a.context.sampleRate) / a.fftSize;
});

test("the servo's arm turns to the pulse, the buzzer's pitch sounds, and another person watches", async ({ page }) => {
  test.setTimeout(150_000);
  const ws = `${URL_.replace("http", "ws")}/rpc`;
  const join_ = async (id: string, cell?: string) => {
    step(`${id} connects`);
    const s = await answered(`${id} connects`, connectSession(ws, { kind: "human", id }, WebSocket as never, 10_000, undefined, cell ? { cell } : undefined));
    const call = s.call as (m: string, p: unknown) => Promise<unknown>;
    return Object.assign(s, { call: ((m: string, p: unknown) => {
      if (m !== "live.state") step(`${id}: ${m}`);
      return answered(`${id}: ${m}`, call(m, p));
    }) as typeof s.call });
  };
  const main = await join_("Ben");
  const { designId: id } = await main.call("examples.add", { id: "knob-servo" });
  const c = await join_("Ben", id);
  // The program comes built, so this shouldn't need the tools. But the breadboard's Play is off wherever nothing can be
  // built (BreadboardLayer.tsx, `why`), also for a program that is built. Once that is mended, this skip goes.
  test.skip(!!(await c.call("code.list", {})).noBuild, "no Arduino AVR core here: the breadboard's Play is off");

  // The test's own program beside the example's, with its committed build.
  const FW = join(ROOT, "fixtures/firmware"), P = "a-servo-tone";
  const made = await c.call("code.write", { program: P, title: "Servo and tone", main: "servo-tone.ino", files: { "servo-tone.ino": readFileSync(join(FW, "servo-tone.ino"), "utf8") } });
  const at = join(dir, "kb/projects/knob-servo/knob-servo/views/code", P);
  mkdirSync(join(at, "build"), { recursive: true });
  for (const e of ["hex", "elf"]) copyFileSync(join(FW, `servo-tone.${e}`), join(at, "build", `servo-tone.${e}`));
  const code = JSON.parse(readFileSync(join(at, "code.json"), "utf8")) as object;
  writeFileSync(join(at, "code.json"), JSON.stringify({ ...code, build: { ok: true, at: "2026-12-24T00:00:00.000Z", sourceHash: made.sourceHash, tool: "committed with the test", hex: "build/servo-tone.hex", elf: "build/servo-tone.elf", problems: [] } }));

  const items = async () => (await (main as unknown as { call(m: string, p: unknown): Promise<unknown> }).call("niulang.items.list", {})) as { id: string; views?: string[] }[];
  await expect.poll(async () => (await items()).find((i) => /knob-servo/.test(i.id))?.views, { timeout: 30_000 }).toContain("breadboard");
  const open = `${URL_}/niulang/?item=${encodeURIComponent((await items()).find((i) => /knob-servo/.test(i.id))!.id)}&view=breadboard`;
  step("the page opens");
  await page.goto(open);
  await page.waitForFunction(() => "M1" in ((window as unknown as W).__niulangWired?.scene.arms() ?? {}), null, { timeout: 30_000 });
  if (PARTS) {
    const row = page.getByTestId("breadboard-pane").getByRole("button", { name: /M1/ });
    await expect(row).not.toContainText("plain", { timeout: 60_000 });
  }
  step("Play");
  await page.getByLabel("Program").selectOption(P);
  await page.getByLabel("Turn RV1").fill("0.25");
  await page.getByTestId("run-play").click();

  const state = async (s = c) => (await s.call("live.state", {})).state;
  // The arm in the picture (turned half round with its case) points where the run's servo is, and that is what the pulse says.
  const base = 180;
  const shown = async () => ((((await arm(page)) - base) % 360) + 360) % 360;
  // The pulse as measured on the pin: tone()'s interrupts make the sketch's own delay some 40 µs longer, as on a real Uno.
  const follows = async (knob: number) => {
    const asked = 500 + (Math.round(knob * 1023) * 2000) / 1023;
    await expect.poll(async () => {
      const us = ((await state())?.parts["M1"]?.servo?.pulse ?? 0) * 1e6;
      return us > asked - 5 && us < asked + 80 && Math.abs((await shown()) - ((us - 620) / 1800) * 180) < 2;
    }, { timeout: 30_000 }).toBe(true);
  };
  await follows(0.25);
  await page.getByTestId("breadboard-pane").getByRole("button", { name: /M1/ }).click();
  await expect(page.getByTestId("wired-servo")).toContainText(/Pulse \d+ µs · Arm at \d+°/);

  step("the arm follows; sound on");
  // Silent until it is turned on; then the pitch on the pin.
  const sound = page.getByTestId("live-sound");
  expect(await heard(page)).toBe(0);
  await sound.getByRole("button", { name: "Sound off" }).click();
  await expect(sound).toContainText("The pitch follows the program. How loud a buzzer is and what it sounds like aren't simulated.");
  await expect.poll(() => heard(page), { timeout: 10_000 }).toBeGreaterThan(430);
  expect(await heard(page)).toBeLessThan(450);
  if (SHOTS) await page.screenshot({ path: join(SHOTS, "servo-45.png") });

  step("the knob further");
  // The knob further: the arm goes over, and the program's other note.
  await page.getByTestId("breadboard-pane").getByRole("button", { name: /RV1/ }).click();
  await page.getByLabel("Turn RV1").fill("0.75");
  await follows(0.75);
  await expect.poll(() => heard(page), { timeout: 10_000 }).toBeGreaterThan(870);
  expect(await heard(page)).toBeLessThan(890);
  const set = () => page.evaluate(() => (window as unknown as W).__qixiSound!.playing()["BZ1"] ?? 0);
  await expect.poll(async () => Math.abs((await set()) - (await state())!.parts["BZ1"]!.sound!.hz)).toBeLessThan(1);
  // A held note isn't broken up, also while the run is slower than the clock and the sound lines up again and again.
  const gaps = await page.evaluate(async () => {
    const p = (window as unknown as W).__qixiSound!;
    let n = 0;
    for (const end = performance.now() + 1500; performance.now() < end; await new Promise((r) => setTimeout(r, 10))) if (!p.playing()["BZ1"]) n++;
    return n;
  });
  expect(gaps).toBe(0);
  await sound.getByRole("button", { name: "Mute" }).click();
  await expect.poll(() => heard(page)).toBe(0);
  await sound.getByRole("button", { name: "Unmute" }).click();
  await expect.poll(() => heard(page)).toBeGreaterThan(870);
  if (SHOTS) await page.screenshot({ path: join(SHOTS, "servo-135.png") });

  step("Pause");
  // Pause: silent, and the arm stays.
  await page.getByTestId("run-play").click();
  await expect.poll(async () => (await state())?.status).toBe("paused");
  await expect.poll(() => heard(page)).toBe(0);
  const still = await shown();
  await page.waitForTimeout(300);
  expect(await shown()).toBe(still);

  // Another person on the cell: they see Ben's run, and can't work it until Ben lets them.
  const mei = await join_("Mei", id);
  expect(await state(mei)).toMatchObject({ by: "Ben", may: "watch" });
  await expect(mei.call("live.do", { do: "play" })).rejects.toThrow(/This is Ben's run/);
  const whose = page.getByTestId("whose-run");
  await expect(whose).toContainText("Mei is watching.");
  await whose.getByRole("button", { name: "Let others work it" }).click();
  await expect.poll(async () => (await state(mei))?.may).toBe("steer");
  await mei.call("live.input", { ref: "RV1", input: { kind: "position", value: 0.3 }, run: (await state(mei))!.id });
  await expect.poll(async () => (await state())?.parts["RV1"]?.position).toBeCloseTo(0.3, 2);
  step("Stop");
  // Ben's own is ended; Mei starts one: Ben watches it on this screen.
  await page.getByRole("button", { name: "Stop" }).click();
  await expect.poll(() => state()).toBeNull();
  await mei.call("live.start", { program: P });
  await expect(whose).toContainText("Mei's run. You are watching.");
  await expect(page.getByTestId("run-play")).toBeDisabled();
  if (SHOTS) await page.screenshot({ path: join(SHOTS, "watching.png") });
  await whose.getByRole("button", { name: "Start my own" }).click();
  // A start takes a few seconds on a busy machine: its worker reads the program from source.
  await expect.poll(async () => (await state())?.by, { timeout: 30_000 }).toBe("Ben");
  expect((await state(mei))!.by).toBe("Mei");
  for (const s of [mei, c, main]) s.close();
});
