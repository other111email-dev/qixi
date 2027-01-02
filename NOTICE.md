# Qixi: copyright and licence

七夕 Qixi (织女 Zhinü and 牛郎 Niulang)

Copyright (C) 2026 Ben <370136257+other111email-dev@users.noreply.github.com>

This program is free software: you can redistribute it and/or modify
it under the terms of the GNU Affero General Public License as published
by the Free Software Foundation, either version 3 of the License, or
(at your option) any later version.

This program is distributed in the hope that it will be useful,
but WITHOUT ANY WARRANTY; without even the implied warranty of
MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE.  See the
GNU Affero General Public License for more details.

You should have received a copy of the GNU Affero General Public License
along with this program.  If not, see <https://www.gnu.org/licenses/>.

The licence text is in [LICENSE](LICENSE). SPDX: `AGPL-3.0-or-later`.

In plain words: you can use Qixi for anything, including designing products for your employer or your own company, and owe nothing. If you give a changed Qixi to others, or let others use a changed Qixi over a network, you must offer them its source under the same licence. Settings → About in both apps links the source of the copy you run.

## Your designs are yours

What you make with Qixi is yours, under whatever terms you choose: schematics, boards, mechanical parts and assemblies, drawings, knowledge bases (cells, knowledge, chats, notes), simulations, exports (KiCad, STEP, DXF, PDF, netlists, SPICE decks) and fab files. Qixi's licence does not cover them, in the same way KiCad's licence does not cover the boards people design with KiCad.

Where Qixi itself puts content of its own into your designs, that content is under CC0-1.0 (next section), so it puts no conditions on your designs either.

## Content Qixi copies into your designs: CC0-1.0

The content below is what Qixi copies, or writes as text and data, into a person's knowledge base or designs. To the extent possible under law, its author has waived all copyright and related rights to it under **CC0 1.0 Universal** ([licenses/CC0-1.0.txt](licenses/CC0-1.0.txt), <https://creativecommons.org/publicdomain/zero/1.0/legalcode>). Where it is a table or text inside a program file, the waiver covers that content as it lands in your knowledge base or design; the program code around it stays AGPL-3.0-or-later.

**Files copied whole**

- `packages/board/src/layout/technologies/jlc-2layer-1.6mm/technology.json`, `jlc-2layer-1.6mm-2oz/`, `jlc-4layer-1.6mm/`, `jlc-6layer-1.6mm/`, `jlccnc-sheet-metal/`, `jlccnc-cnc-milling/`, `jlc3dp-fdm/`, `prusa-fdm-0.4/` and `prusa-nextruder-0.4/technology.json`: the fab technology files `zhinu tech seed` copies into a knowledge base's `technologies/` (the numbers are facts from the fabs' and the printer maker's public pages).

- The examples' schematics, program sources and text: `fixtures/kicad/blink/`, `fixtures/kicad/knob_dimmer/`, `fixtures/kicad/knob_servo/`, `fixtures/kicad/knob_arm/`, `fixtures/kicad/knob_motor/`, `fixtures/kicad/uno_lcd/`, `fixtures/kicad/uno_oled/`, `fixtures/kicad/pico_button/`, `fixtures/firmware/blink.ino`, `fixtures/firmware/knob-dimmer.ino`, `fixtures/firmware/knob-servo.ino`, `fixtures/firmware/knob-arm.ino`, `fixtures/firmware/knob-motor.ino`, `fixtures/firmware/lcd.ino`, `fixtures/firmware/oled.ino`, `fixtures/firmware/pico-button.ino`, `fixtures/examples/`. A built program (`.hex`, `.elf`) also holds parts of the Arduino AVR core (LGPL-2.1-or-later) and avr-libc, or for the Pico parts of Arduino's Mbed OS core, which keep their own licences.

- The shared parts library's rules, planted bad samples and the made-up part they change, copied from `qixi-library`: `packages/server/src/shared-library/rules.mjs` and `part-classes.mjs` (written from `packages/kb/src/part-classes.ts`), `fixtures/shared-library/`.

**Text and data written into a knowledge base**

- A new knowledge base's files (`_kb/kb.json`, `_kb/README.md`, `_kb/ownership.md`, AGENTS.md part, READMEs, `.gitignore`, `.gitattributes`, the default knowledge vocabulary): `packages/kb/src/config.ts`, `kb-files.ts`, `layout.ts`, `cell-paths.ts`, `jsonl.ts`, `knowledge.ts`.
- The testbenches README: `packages/kb/src/testbench.ts`. README text written by knowledge base migrations: `packages/kb-host/src/kb-v*.ts`, `packages/kb-host/src/libraries-technologies-v6.ts`.
- Technology READMEs written when seeding: `packages/kb/src/technology-layout.ts`.
- The default parts policy (`_kb/parts-policy.json`): `packages/core/src/parts-policy.ts`.
- The fault catalogue's modes and shares, as they go into fault and FMEA rows: `packages/core/src/fault-catalogue.ts`.

**Content placed into designs, libraries and exports**

- Qixi's generic library (symbols, pinouts and model entries embedded in a design when placed): `packages/core/src/generic-library.ts`, `generic-sim.ts`, `generic-logic.ts`.
- Block templates expanded into schematic parts: `packages/core/src/block-templates.ts`.
- Stand-in simulation models and the model templates fitted into a model library: `packages/core/src/sim-standins.ts`, `packages/core/src/model-fit.ts`.
- What the generators write into library cells: footprints (`packages/core/src/land-pattern.ts`), symbols (`symbol-gen.ts`), 3D models and their dot font (`model-gen.ts`, `model-gen-font.ts`), n-port blocks and connectors (`generators.ts`).
- Standard hardware geometry built into assemblies: `packages/core/src/fasteners.ts`, `packages/core/src/machine-parts.ts` and `gear-teeth.ts`, `packages/niulang-core/src/holes.ts`.
- The drawing frame and title block in drawing exports: `packages/niulang-core/src/drawing.ts`.

## Third-party content keeps its own licence

Some content Qixi copies into designs is not Qixi's own and keeps its licence; [THIRD-PARTY-NOTICES.md](THIRD-PARTY-NOTICES.md) and [licenses/](licenses/) have the details. In particular:

- `packages/board/src/layout/technologies/gf180mcu/technology.json`: layer numbers and design rules from GlobalFoundries' GF180MCU PDK, Copyright 2022 GlobalFoundries PDK Authors, Apache-2.0 ([licenses/GF180MCU-Apache-2.0.txt](licenses/GF180MCU-Apache-2.0.txt)).
- Fonts in `packages/niulang-core/fonts/`: a subset of Droid Sans Fallback (Apache-2.0) is embedded in exported PDFs; Liberation Sans 2 (SIL OFL-1.1) outlines become sketch text geometry. Both licences allow this in your documents and parts.
- KiCad's symbol and footprint libraries, by the KiCad Libraries contributors, ship with Qixi unchanged, in a folder of their own, under CC-BY-SA 4.0 with KiCad's exception for designs ([licenses/KiCad-libraries-LICENSE.md](licenses/KiCad-libraries-LICENSE.md)). A design that uses them stays yours, under any terms; passing on the libraries themselves as a collection keeps their licence. A KiCad installed on your computer is used instead of this copy. KiCad's 3D models are not shipped: they come from your KiCad install, or are fetched when you ask, under the same licence.
- `fixtures/firmware/*.hex` and `*.elf` (test files, not part of Qixi's program): our own test sketches compiled together with the Arduino AVR core 1.8.6, Copyright Arduino LLC and contributors, LGPL-2.1-or-later ([licenses/LGPL-2.1.txt](licenses/LGPL-2.1.txt); source: <https://github.com/arduino/ArduinoCore-avr>, tag 1.8.6), and avr-libc (modified BSD). `fixtures/firmware/build.sh` (`build-elf.ts` for `servo-tone`, `lcd`, `lcd-i2c`, `oled`, `i2c-edges` and `i2c-reset`) builds them again from the sketches beside them, with that core or a changed one. None holds an Arduino library: `servo-tone` makes the servo's pulse itself, and the display sketches drive the pins and the I2C hardware themselves.
- `fixtures/examples/pico-button/built/pico-button.elf`, copied into a knowledge base with the example Pico button: Qixi's own sketch compiled together with Arduino's Mbed OS RP2040 core 4.1.5 (LGPL-2.1-or-later, [licenses/LGPL-2.1.txt](licenses/LGPL-2.1.txt); source: <https://github.com/arduino/ArduinoCore-mbed>, 4.1.5), Mbed OS with CMSIS and Arm's RTX5 kernel (Apache-2.0, [licenses/Mbed-OS-Apache-2.0.txt](licenses/Mbed-OS-Apache-2.0.txt); some of Mbed OS's files are MIT), Raspberry Pi's Pico SDK (BSD-3-Clause, [licenses/Pico-SDK-BSD-3-Clause.txt](licenses/Pico-SDK-BSD-3-Clause.txt)), newlib (BSD-style licences, [licenses/newlib-COPYING.txt](licenses/newlib-COPYING.txt)) and libgcc (GPL-3.0 with GCC's runtime library exception, [licenses/GPL-3.0.txt](licenses/GPL-3.0.txt), [licenses/GCC-runtime-library-exception-3.1.txt](licenses/GCC-runtime-library-exception-3.1.txt)). `node fixtures/examples/build.ts pico-button` builds it again. It holds nothing of the Pico's boot ROM.
- `fixtures/firmware/esp32-blink.bin` (a test file, not part of Qixi's program): our own sketch `esp32-blink.ino` compiled together with Espressif's Arduino core for the ESP32 3.3.8 (LGPL-2.1-or-later, [licenses/LGPL-2.1.txt](licenses/LGPL-2.1.txt); source: <https://github.com/espressif/arduino-esp32>, tag 3.3.8). By the linker's map it holds parts of ESP-IDF v5.5 with its second boot stage, Espressif's prebuilt [coexistence library](https://github.com/espressif/esp-coex-lib) and Mbed TLS (Apache-2.0, [licenses/Espressif-Apache-2.0.txt](licenses/Espressif-Apache-2.0.txt)), FreeRTOS and the Xtensa HAL (MIT), the TLSF allocator and newlib (BSD-style; all four in [licenses/ESP32-program-parts.txt](licenses/ESP32-program-parts.txt)), and libgcc and libstdc++ (GPL-3.0 with GCC's runtime library exception, [licenses/GPL-3.0.txt](licenses/GPL-3.0.txt), [licenses/GCC-runtime-library-exception-3.1.txt](licenses/GCC-runtime-library-exception-3.1.txt)). `node fixtures/firmware/build-esp32.ts` builds it again, with that core or a changed one.
- `packages/server/esp32/esp32_rev300_rom.elf`, the ESP32's boot ROM, unchanged from Espressif's [esp-rom-elfs](https://github.com/espressif/esp-rom-elfs) release 20260528: Copyright (c) 2015-2022 Espressif Systems (Shanghai) Co. Ltd., Apache-2.0 ([licenses/Espressif-Apache-2.0.txt](licenses/Espressif-Apache-2.0.txt)). It includes [third-party libraries](https://docs.espressif.com/projects/esp-idf/en/latest/esp32/COPYRIGHT.html#rom-source-code-copyrights).
- `packages/server/esp32/qixi-esp32.wasm`, the ESP32's emulator: esp32sim v0.5.0 (MIT, [licenses/esp32sim-MIT.txt](licenses/esp32sim-MIT.txt)) with Qixi's patch and board, a few parts of it made from Espressif's sources, among them the tables for the top of the ADC's range that Qixi's patch copies from ESP-IDF v5.5.4 (`adc_cali_line_fitting.c`, Copyright 2015-2023 Espressif Systems (Shanghai) CO LTD) (Apache-2.0, the file above), and parts of Rust's standard library with hashbrown, dlmalloc and compiler_builtins (used under MIT, Unicode-3.0 and Apache-2.0 WITH LLVM-exception, [licenses/Rust-standard-library.txt](licenses/Rust-standard-library.txt)). It holds no other crates.
- The character shapes of the simulated 16x2 display (`packages/core/src/lcd-font.ts`) were drawn for Qixi, not copied from a display's character ROM; they are part of Qixi, under its licence.
- Google's "G" on the sign-in page of a server (`packages/server/src/access/page.ts`) is Google's trademark, used as its [branding guidelines](https://developers.google.com/identity/branding-guidelines) demand of a "Sign in with Google" button. It is not under Qixi's licence.
- The dependencies Qixi runs on (npm packages, ngspice, Open CASCADE Technology and others) are listed with their licences in THIRD-PARTY-NOTICES.md.
