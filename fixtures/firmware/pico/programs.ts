/**
 * The Pico's test programs (D0538), written by hand from the RP2040 datasheet's register tables. They are meant to run on a real Pico
 * too (not tried on one): each has a boot stage of our own (flash read with the plain 03h command, slowly) with its checksum.
 * `node fixtures/firmware/pico/build.ts` writes them as .uf2 files.
 */
import { Thumb } from "./thumb.ts";

const FLASH = 0x10000000, SET = 0x2000, CLEAR = 0x3000;
const RESETS = 0x4000c000, CLOCKS = 0x40008000, IO = 0x40014000, PADS = 0x4001c000, XOSC = 0x40024000, UART0 = 0x40034000, ADC = 0x4004c000, PWM = 0x40050000;
const TIMER = 0x40054000, WATCHDOG = 0x40058000, SSI = 0x18000000, SIO = 0xd0000000, NVIC = 0xe000e100, VTOR = 0xe000ed08;
/** Bits of RESETS (2.14.3). */
const R = { adc: 1 << 0, io: 1 << 5, pads: 1 << 8, pwm: 1 << 14, timer: 1 << 21, uart0: 1 << 22 };

/** Put one constant in a register of the chip; uses r0 and r1. */
const put = (t: Thumb, address: number, value: number) => t.ldc(0, address).ldc(1, value >>> 0).str(1, 0);

/** Polynomial 0x04c11db7, not reflected, from all ones (2.8.1.3.1). */
function crc(b: Uint8Array): number {
  let c = 0xffffffff;
  for (const x of b) {
    c ^= x << 24;
    for (let i = 0; i < 8; i++) c = c & 0x80000000 ? (c << 1) ^ 0x04c11db7 : c << 1;
  }
  return c >>> 0;
}
/** The boot stage: serial flash read with command 03h, one bit at a time (4.10.13), then the program's own start. */
function boot(): Uint8Array {
  const t = new Thumb(0x20041f00);
  put(t, SSI + 0x08, 0); // SSIENR off
  put(t, SSI + 0x14, 8); // BAUDR
  put(t, SSI + 0x00, (3 << 8) | (31 << 16)); // CTRLR0: EEPROM read, 32-bit data
  put(t, SSI + 0x04, 0); // CTRLR1: one word
  put(t, SSI + 0xf4, (0x03 << 24) | (2 << 8) | (6 << 2)); // SPI_CTRLR0: command 03h, 8 bits of command, 24 of address
  put(t, SSI + 0x08, 1);
  put(t, VTOR, FLASH + 0x100);
  t.ldc(0, FLASH + 0x100).ldr(1, 0, 0).ldr(2, 0, 4);
  t.mov(13, 1).op16(0x4710); // MOV SP, r1; BX r2
  const code = t.bytes();
  if (code.length > 252) throw new Error("the boot stage is too long");
  const b = new Uint8Array(256);
  b.set(code);
  new DataView(b.buffer).setUint32(252, crc(b.subarray(0, 252)), true);
  return b;
}

/** Boot stage, vector table (with timer 0's interrupt), code. */
export function image(write: (t: Thumb) => void): Uint8Array {
  const at = 0x100 + 48 * 4, t = new Thumb(FLASH + at);
  write(t);
  t.label("stuck").b("stuck");
  // Timer alarm 0: done with it.
  t.label("alarm").ldc(0, TIMER + 0x34).movs(1, 1).str(1, 0).op16(0x4770);
  const code = t.bytes(), out = new Uint8Array(at + code.length), d = new DataView(out.buffer);
  out.set(boot());
  d.setUint32(0x100, 0x20042000, true);
  d.setUint32(0x104, t.address("start"), true);
  for (let i = 2; i < 48; i++) d.setUint32(0x100 + 4 * i, t.address(i === 16 ? "alarm" : "stuck"), true);
  out.set(code, at);
  return out;
}

/** Peripherals out of reset, everything on the 12 MHz crystal, the timer's microseconds, timer 0's interrupt on. */
function begin(t: Thumb, resets: number): void {
  t.label("start");
  put(t, XOSC + 0x0c, 47); // STARTUP: 1 ms
  put(t, XOSC, (0xfab << 12) | 0xaa0); // CTRL: on, 1 to 15 MHz
  t.ldc(0, XOSC + 0x04).label("crystal").ldr(1, 0).lsrs(1, 1, 31).beq("crystal");
  put(t, CLOCKS + 0x30, 2); // CLK_REF from the crystal, and with it CLK_SYS
  put(t, CLOCKS + 0x48, 1 << 11); // CLK_PERI from CLK_SYS
  put(t, WATCHDOG + 0x2c, (1 << 9) | 12); // TICK: 1 µs
  put(t, RESETS + CLEAR, resets);
  t.ldc(0, RESETS + 8).ldc(2, resets).label("reset").ldr(1, 0).op16(0x43ca); // MVNS r2, r1
  t.ldc(3, resets).tst(2, 3).bne("reset");
  put(t, TIMER + 0x38, 1); // INTE
  put(t, NVIC, 1); // ISER
}
/** A GPIO as an output of SIO. */
function output(t: Thumb, gpio: number): void {
  put(t, IO + 8 * gpio + 4, 5);
  put(t, SIO + 0x24, 1 << gpio);
}
/** wait(r0 µs), asleep. */
function wait(t: Thumb): void {
  t.label("wait").ldc(1, TIMER).ldr(2, 1, 0x28).addsr(2, 2, 0).cpsid().str(2, 1, 0x10);
  t.label("asleep").wfi().cpsie().op16(0xbf00).cpsid().ldr(2, 1, 0x20).cmp(2, 0).bne("asleep").cpsie().op16(0x4770);
}

/** UART0 on GP0, 115200 baud. */
function serial(t: Thumb): void {
  put(t, IO + 4, 2); // GP0: UART0 TX
  put(t, UART0 + 0x24, 6); // 12 MHz / (16 × 115200) = 6.51
  put(t, UART0 + 0x28, 33);
  put(t, UART0 + 0x2c, (3 << 5) | (1 << 4)); // 8 bits, FIFOs
  put(t, UART0 + 0x30, (1 << 9) | (1 << 8) | 1);
}
function say(t: Thumb, word: string): void {
  // `say`: "adc 1234\n", the word and r6 in four digits by the chip's own divider (2.3.1.5).
  t.label("say").push(0).movs(7, 9);
  for (const ch of `${word} `) t.movs(0, ch.charCodeAt(0)).bl("send");
  for (const by of [1000, 100, 10, 1]) {
    t.ldc(2, SIO).adds(2, 0x60).str(6, 2, 0).ldc(1, by).str(1, 2, 4);
    for (let i = 0; i < 4; i++) t.b(`div${by}-${i}`).label(`div${by}-${i}`);
    t.ldr(6, 2, 0x14).ldr(0, 2, 0x10).adds(0, 48).bl("send");
  }
  t.movs(0, 10).bl("send").pop(0);
  t.label("send").ldc(1, UART0).label("full").ldr(2, 1, 0x18).lsrs(2, 2, 5).lsls(2, 2, 31).bne("full").str(0, 1).op16(0x4770);
}

/** GP16 and the board's own LED (GP25) half a second on, half a second off. */
export const blink = (): Uint8Array => image((t) => {
  begin(t, R.io | R.pads | R.timer);
  output(t, 16);
  output(t, 25);
  t.label("loop");
  put(t, SIO + 0x1c, (1 << 16) | (1 << 25)); // XOR
  t.ldc(0, 500_000).bl("wait").b("loop");
  wait(t);
});

/**
 * Every 10 ms: GP16 is high while GP2 is pulled low (a button to ground, the chip's own pull-up), GP15's PWM follows the
 * voltage on GP26, and every 100 ms "adc 1234" goes out on UART0 (GP0, 115200 baud).
 */
export const knob = (): Uint8Array => image((t) => {
  begin(t, R.io | R.pads | R.timer | R.adc | R.pwm | R.uart0);
  output(t, 16);
  put(t, IO + 8 * 2 + 4, 5);
  put(t, PADS + 4 + 4 * 2, 0x5a); // input on, 4 mA, pulled up, Schmitt trigger
  put(t, PADS + 4 + 4 * 26, 0x80); // analog: input and output off
  // clk_adc from the USB clock's PLL would be 48 MHz; from the crystal it is 12, and a sample takes 8 µs on a real Pico.
  put(t, CLOCKS + 0x60, (1 << 11) | (3 << 5));
  put(t, ADC, 1); // on
  put(t, IO + 8 * 15 + 4, 4); // PWM channel 7, B
  put(t, PWM + 7 * 0x14 + 0x10, 4095);
  put(t, PWM + 7 * 0x14, 1);
  serial(t);
  t.movs(7, 0);
  t.label("loop");
  // The button.
  t.ldc(0, SIO).ldr(1, 0, 4).ldc(2, 1 << 2).ldc(3, 1 << 16).tst(1, 2).bne("open").str(3, 0, 0x14).b("read");
  t.label("open").str(3, 0, 0x18);
  // The knob: channel 0 once, then its result (r6) as the PWM's level.
  t.label("read").ldc(0, ADC).movs(1, 5).str(1, 0);
  t.label("busy").ldr(1, 0).lsrs(1, 1, 8).lsls(1, 1, 31).beq("busy").ldr(6, 0, 4);
  t.ldc(0, PWM + 7 * 0x14 + 0x0c).lsls(1, 6, 16).str(1, 0);
  t.subs(7, 1).op16(0xd501).bl("say"); // BPL over the call
  t.ldc(0, 10_000).bl("wait").b("loop");
  say(t, "adc");
  wait(t);
});

/** Asks an HC-SR04 ten times a second how far it is: trigger on GP14, echo on GP15; "us 1234" goes out on UART0. */
export const echo = (): Uint8Array => image((t) => {
  begin(t, R.io | R.pads | R.timer | R.uart0);
  output(t, 14);
  put(t, IO + 8 * 15 + 4, 5);
  serial(t);
  t.label("loop");
  put(t, SIO + 0x14, 1 << 14);
  t.ldc(0, 20).bl("wait");
  put(t, SIO + 0x18, 1 << 14);
  t.ldc(0, SIO).ldc(3, 1 << 15).ldc(5, TIMER);
  t.label("low").ldr(1, 0, 4).tst(1, 3).beq("low").ldr(4, 5, 0x28);
  t.label("high").ldr(1, 0, 4).tst(1, 3).bne("high").ldr(6, 5, 0x28);
  t.op16(0x1a00 | (4 << 6) | (6 << 3) | 6).bl("say"); // SUBS r6, r6, r4
  t.ldc(0, 100_000).bl("wait").b("loop");
  say(t, "us");
  wait(t);
});

/** Blocks of 256 bytes as Microsoft's UF2 has them (2.8.4.2), family RP2040. */
export function uf2(flash: Uint8Array): Uint8Array {
  const n = Math.ceil(flash.length / 256), out = new Uint8Array(n * 512), d = new DataView(out.buffer);
  for (let i = 0; i < n; i++) {
    [0x0a324655, 0x9e5d5157, 0x2000, FLASH + i * 256, 256, i, n, 0xe48bff56].forEach((x, k) => d.setUint32(i * 512 + 4 * k, x, true));
    out.set(flash.subarray(i * 256, (i + 1) * 256), i * 512 + 32);
    d.setUint32(i * 512 + 508, 0x0ab16f30, true);
  }
  return out;
}
