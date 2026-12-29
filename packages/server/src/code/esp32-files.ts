/** What an ESP32's live run needs from packages/server/esp32 (Q0114), read here and handed to the worker, which opens no file. */
import { readFileSync } from "node:fs";
import type { Esp32Files } from "./live-types.ts";

let files: Esp32Files | undefined;

export function esp32Files(): Esp32Files {
  const read = (n: string) => new Uint8Array(readFileSync(new URL(`../../esp32/${n}`, import.meta.url)));
  return (files ??= { wasm: read("qixi-esp32.wasm"), rom: read("esp32_rev300_rom.elf") });
}
