/**
 * A brushed DC motor in the quick circuit (Q0150): for a voltage tried across it, its current and that current's slope at
 * the end of an implicit stage, with its speed solved along. So for Newton's method it is a part like a diode, and nothing
 * in it is stepped behind the circuit's back. Its numbers are dc-motor.ts'. Portable.
 *
 *   V = R·i + L·di/dt + k·w      J·dw/dt = k·i − s·hold      s: the way it turns
 *
 * At rest friction holds up to its size, exactly: no soft step around zero.
 */
import type { MotorConstants } from "./dc-motor.ts";

/** Its state: amps, rad/s, rad, and the time integral of the amps. */
const I = 0, W = 1, TURN = 2, SUM = 3;

export class QuickMotor {
  readonly c: MotorConstants;
  readonly s = new Float64Array(4);
  /** What a stage starts from, and what it came to. */
  private readonly from = new Float64Array(2);
  private readonly one = new Float64Array(2);
  private readonly to = new Float64Array(2);
  /** di/dv of the last `amps`. */
  slope = 0;

  constructor(c: MotorConstants) { this.c = c; }

  get current(): number { return this.s[I]!; }
  /** rad/s, + with + on its first pin. */
  get speed(): number { return this.s[W]!; }
  /** rad since the run began; it goes on over whole turns. */
  get turn(): number { return this.s[TURN]!; }
  get charge(): number { return this.s[SUM]!; }

  /** The current at the end of a stage of `a` seconds with `v` across it. */
  amps(v: number, a: number): number {
    const { r, l, k, hold, j } = this.c, { from, to } = this, ih = from[I]!, wh = from[W]!;
    // Held: friction takes all of what would move it, as long as that is no more than friction can be.
    const d = l + a * r, i = (l * ih + a * v) / d;
    const push = (wh * j) / a + k * i;
    if (Math.abs(push) <= hold) {
      this.slope = a / d;
      to[W] = 0;
      return (to[I] = i);
    }
    // Turning the way it is pushed.
    const A = wh - (a / j) * Math.sign(push) * hold, B = (a / j) * k, all = d + a * k * B, x = (l * ih + a * v - a * k * A) / all;
    this.slope = a / all;
    to[W] = A + B * x;
    return (to[I] = x);
  }

  // The two stages of the circuit's step (quick-circuit.ts), `g` its γ and `h` the step.
  first(): void {
    this.from[I] = this.s[I]!;
    this.from[W] = this.s[W]!;
  }
  second(g: number): void {
    for (const x of [I, W]) {
      this.one[x] = this.to[x]!;
      this.from[x] = this.s[x]! + ((1 - g) / g) * (this.to[x]! - this.s[x]!);
    }
  }
  /** How far the stages differ, as volts of its winding. */
  miss(): number {
    const off = (x: number) => Math.abs(this.to[x]! - this.from[x]! - (this.one[x]! - this.s[x]!));
    return Math.max(this.c.k * off(W), this.c.l ? this.c.r * off(I) : 0);
  }
  /** The step is taken. Answers how much it changed, in volts. */
  take(h: number): number {
    const { s, to, c } = this, moved = Math.max(c.k * Math.abs(to[W]! - s[W]!), c.r * Math.abs(to[I]! - s[I]!));
    this.steady(h, to[I]!, to[W]!);
    s[I] = to[I]!;
    s[W] = to[W]!;
    return moved;
  }
  /** Time goes on by `h`; to these, or as it is. */
  steady(h: number, i = this.s[I]!, w = this.s[W]!): void {
    this.s[TURN]! += (h * (this.s[W]! + w)) / 2;
    this.s[SUM]! += (h * (this.s[I]! + i)) / 2;
  }
}
