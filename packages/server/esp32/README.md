# The ESP32's emulator in a live run

`qixi-esp32.wasm` is [esp32sim](https://github.com/mikroverk/esp32sim) with a small board of ours whose pins are the live run's circuit (Q0114). `../src/code/live-esp32.ts` runs it.

commit: df873fe5de8746952d4bb556fe1c7d1fa2d6b2dc

sha256 of `qixi-esp32.wasm`: e6d545c59530906892c088c1523729f02292b252f536ef18627d09e02625a8ea (built 2026-12-27 with Rust 1.99.0 from this folder and that commit)

| File | What it is |
|---|---|
| `src/lib.rs`, `Cargo.toml`, `build.rs` | The board, and what the live run calls |
| `esp32sim.patch` | What is changed in esp32sim (v0.5.0): the board sees how every pin is set up, gives voltages to the ADC, and the pulls of the pins that belong to the RTC are followed |
| `build.sh` | Builds the `.wasm` from the two, without network |
| `qixi-esp32.wasm` | What it built. Kept here, so nobody needs Rust to run Qixi |
| `esp32_rev300_rom.elf` | Espressif's boot ROM of the chip (revision 3), from their [esp-rom-elfs](https://github.com/espressif/esp-rom-elfs) release 20260528, unchanged |

Licences: NOTICE.md at the top of the repository.
