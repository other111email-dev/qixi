/**
 * The RP2040's pins as a live run has them (D0538). Numbers: Raspberry Pi's RP2040 datasheet (RP-008371-DS, build of
 * 17/12/2026), read on 2026-12-25; cited on each. Portable (D0019).
 */
import type { QuickIo } from "./quick-circuit.ts";

/**
 * On the Pico the chip's pins run on 3.3 V.
 * Strength: Figure 172, "Typical Current vs Voltage curves of a GPIO output", read off at 10 mA for the settings 2, 4, 8
 * and 12 mA (high 2.60, 2.85, 3.03, 3.07 V; low 0.455, 0.30, 0.185, 0.155 V), taken as plain resistances: so to a few per
 * cent there, and too strong beyond it, where the curves bend. Guaranteed (Table 646): 2.62 V high and 0.5 V low at the set current.
 * Pulls: Table 646 gives 50 to 80 kΩ and no typical value; the middle is a choice.
 */
export const PICO_IO: QuickIo = { volts: 3.3, high: [70, 45, 27, 23], low: [45.5, 30, 18.5, 15.5], pull: 65_000, pullDown: 65_000 };
/** Table 646 at 3.3 V: at or below 0.8 V an input reads low, at or above 2 V high. Between, the datasheet promises nothing: it keeps its last value here. */
export const PICO_VIL = 0.8;
export const PICO_VIH = 2;
/** Table 643: a pin takes the supply + 0.5 V at most. */
export const PICO_PIN_MAX_V = 3.8;
/** Table 646, IIOVDD_MAX and IIOVSS_MAX: all pins together, given and taken. There is no limit for one pin. */
export const PICO_ALL_PINS_A = 0.05;
/** The part of flash a Pico has. */
export const PICO_FLASH_BYTES = 2 * 1024 * 1024;
