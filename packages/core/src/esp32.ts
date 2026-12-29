/**
 * The classic ESP32's pins as a live run has them (Q0114). Numbers: Espressif's ESP32 Series Datasheet v5.3, read on
 * 2026-12-27; cited on each. Portable (D0019).
 */
import type { QuickIo } from "./quick-circuit.ts";

/**
 * The chip's pins run on the board's 3.3 V.
 * Strength: Table 5-3 gives two points, both typical and at the strongest of four settings: 40 mA at 2.64 V high and 28 mA
 * at 0.495 V low, taken here as plain resistances (16.5 and 17.7 Ω). The others are in the proportion of the currents the
 * notes on the pin list give the settings, 5, 10, 20 and 40 mA. A program that changes nothing has the third, 20 mA.
 * Not here: a pin gives less when many give at once (Table 5-3, note 2: down to about 29 mA).
 * Pulls: Table 5-3, 45 kΩ typical, up and down.
 */
export const ESP32_IO: QuickIo = { volts: 3.3, high: [132, 66, 33, 16.5], low: [141, 70.7, 35.4, 17.7], pull: 45_000, pullDown: 45_000 };
/** The setting pins have after reset, an index into ESP32_IO's lists. */
export const ESP32_DRIVE = 2;
/** Table 5-3: an input reads low at or below 0.25 × 3.3 V and high at or above 0.75 × 3.3 V. Between, nothing is promised: it keeps its last value here. */
export const ESP32_VIL = 0.825;
export const ESP32_VIH = 2.475;
/** Table 5-3, VIH's maximum: the supply + 0.3 V. */
export const ESP32_PIN_MAX_V = 3.6;
/** Table 5-1: all pins together. */
export const ESP32_ALL_PINS_A = 1.2;
/** The flash of the DevKitC V4 (4 MB in its module). */
export const ESP32_FLASH_BYTES = 4 * 1024 * 1024;
/** GPIOs on the DevKitC V4's headers that a program may use; 6 to 11 go to the module's flash. */
export const ESP32_GPIOS: readonly number[] = [0, 1, 2, 3, 4, 5, 12, 13, 14, 15, 16, 17, 18, 19, 21, 22, 23, 25, 26, 27, 32, 33, 34, 35, 36, 39];
/** Pins with an analog input (datasheet, Peripheral Pin Configurations: ADC1 32 to 39, ADC2 0, 2, 4, 12 to 15, 25 to 27). */
export const ESP32_ANALOG: readonly number[] = [0, 2, 4, 12, 13, 14, 15, 25, 26, 27, 32, 33, 34, 35, 36, 39];

/** The version of Espressif's Arduino core that Qixi's builds and runs were tried with. */
export const ESP32_CORE_TRIED = "3.3.8";
/** What to say of a build with another one; `tool` as a build names it (CodeBuild.tool). */
export function esp32OtherCore(tool: string): string | undefined {
  const v = /core for the ESP32 ([\w.+-]+)/.exec(tool)?.[1];
  return !v || v === ESP32_CORE_TRIED ? undefined : `This is built with version ${v} of Espressif's core. Qixi was only tried with ${ESP32_CORE_TRIED}: another one may not build, or may run differently here.`;
}

/**
 * What a program for an ESP32 uses that isn't simulated: said before the run, so nobody waits for a network that never
 * comes. Found by the headers the program's own files include, the libraries it was built with (`tool`, CodeBuild.tool: a
 * library may use I2C where the program doesn't say so) and the functions its files name.
 */
export function esp32Lacks(sources: Record<string, string>, tool = ""): string[] {
  const text = Object.entries(sources).filter(([f]) => !/\.(md|txt)$/i.test(f)).map(([, t]) => t.slice(0, 256 * 1024)).join("\n");
  const has = new Set([...text.matchAll(/^[ \t]*#[ \t]*include[ \t]*[<"]([\w./-]{1,80})[>"]/gm)].map((m) => m[1]!.toLowerCase()));
  for (const l of tool.split(", ").slice(1)) has.add(l.replace(/ (\([^)]*\)|[\w.+-]+)$/, "").replace(/ library$/i, "").toLowerCase());
  const code = text.replace(/\/\*[^]*?(?:\*\/|$)|\/\/[^\n]*|"(?:[^"\\\n]|\\.)*"?/g, " ");
  const any = (re: RegExp) => [...has].some((h) => re.test(h)), calls = (re: RegExp) => re.test(code);
  const out: string[] = [];
  if (any(/^(wifi|httpclient|webserver|esp_now|esp_wifi|esp32_now|asyncudp|arduinoota|espmdns|httpupdate|esphttpserver|espasyncwebserver|pubsubclient|networkclient|esp_http)/)) out.push("Wi-Fi isn't simulated: this program will find no network.");
  if (any(/^(bluetoothserial|ble|nimble|simpleble|esp_bt|esp_gap)/)) out.push("Bluetooth isn't simulated: nothing will answer this program.");
  if (any(/^((wire|spi|sd|sd_mmc)(\.h)?$|driver\/(i2c|spi|i2s)|esp_i2s|i2s)/) || any(/liquidcrystal_i2c|^adafruit_(gfx|ssd1306|bme|bmp)/)) out.push("I2C, SPI and I2S of the ESP32 aren't connected to the circuit yet: a part on such a bus doesn't answer.");
  if (any(/neopixel|fastled|driver\/rmt|irremote/)) out.push("Pulse trains the ESP32 makes with its RMT unit (addressable LEDs, infrared) don't reach the circuit.");
  if (any(/^(driver\/twai|eth\.h|ethernet)/)) out.push("The ESP32's CAN (TWAI) and Ethernet aren't simulated: nothing will answer this program.");
  if (calls(/\btouch(Read|AttachInterrupt|AttachInterruptArg|SleepWakeUpEnable)\b/)) out.push("Touch pins aren't simulated: touchRead() always gives the same number, as if nobody touched.");
  if (calls(/\bsigmaDelta(Attach|Write)\b/) || any(/^driver\/(sdm|sigmadelta)/)) out.push("Sigma-delta output isn't simulated: sigmaDeltaAttach() reports success, but the pin stays off here.");
  if (calls(/\btemperatureRead\b/)) out.push("The chip's own temperature isn't simulated: temperatureRead() always gives the same number.");
  if (calls(/\b(noInterrupts|(port|task)DISABLE_INTERRUPTS|(port|task)ENTER_CRITICAL|xTaskCreate(PinnedToCore|Universal)?|enableLoopWDT|enableCore[01]WDT|esp_task_wdt_\w+)\b/)) out.push("The ESP32's interrupt and task watchdogs aren't simulated: a program that hangs with interrupts off, or lets a watched task hang, stays hung here where the real chip reports it or starts again.");
  return out;
}
