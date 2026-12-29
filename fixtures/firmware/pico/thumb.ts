/**
 * A very small assembler for the Pico's test programs (D0538): the Thumb instructions they use (Armv6-M Architecture
 * Reference Manual, A6.7), labels, constants kept after the code. Written so the programs need no compiler and nobody's code.
 */
type Reg = number;
export class Thumb {
  private readonly out: (number | ((at: number) => number))[] = [];
  private readonly labels = new Map<string, number>();
  private readonly pool: { value: number | string; at: number[] }[] = [];
  readonly base: number;
  constructor(base: number) {
    this.base = base;
  }
  private op(x: number | ((at: number) => number)): this {
    this.out.push(x);
    return this;
  }
  label(name: string): this {
    if (this.labels.has(name)) throw new Error(`${name} is there twice`);
    this.labels.set(name, this.out.length * 2);
    return this;
  }
  private to(name: string): number {
    const a = this.labels.get(name);
    if (a === undefined) throw new Error(`no label ${name}`);
    return a;
  }
  /** Load a constant, or a label's address (with its Thumb bit). */
  ldc(d: Reg, value: number | string): this {
    let p = this.pool.find((x) => x.value === value);
    if (!p) this.pool.push((p = { value, at: [] }));
    p.at.push(this.out.length);
    const it = p;
    return this.op((at) => {
      const off = (this.where.get(it)! - ((at + 4) & ~3)) / 4;
      if (off < 0 || off > 255) throw new Error("a constant is too far away");
      return 0x4800 | (d << 8) | off;
    });
  }
  private readonly where = new Map<object, number>();
  ldr(t: Reg, n: Reg, offset = 0): this { return this.op(0x6800 | ((offset / 4) << 6) | (n << 3) | t); }
  str(t: Reg, n: Reg, offset = 0): this { return this.op(0x6000 | ((offset / 4) << 6) | (n << 3) | t); }
  movs(d: Reg, imm: number): this { return this.op(0x2000 | (d << 8) | imm); }
  mov(d: Reg, m: Reg): this { return this.op(0x4600 | ((d & 8) << 4) | (m << 3) | (d & 7)); }
  adds(d: Reg, imm: number): this { return this.op(0x3000 | (d << 8) | imm); }
  addsr(d: Reg, n: Reg, m: Reg): this { return this.op(0x1800 | (m << 6) | (n << 3) | d); }
  subs(d: Reg, imm: number): this { return this.op(0x3800 | (d << 8) | imm); }
  lsls(d: Reg, m: Reg, n: number): this { return this.op((n << 6) | (m << 3) | d); }
  lsrs(d: Reg, m: Reg, n: number): this { return this.op(0x0800 | (n << 6) | (m << 3) | d); }
  tst(n: Reg, m: Reg): this { return this.op(0x4200 | (m << 3) | n); }
  cmp(n: Reg, imm: number): this { return this.op(0x2800 | (n << 8) | imm); }
  push(regs: number): this { return this.op(0xb500 | regs); } // and LR
  pop(regs: number): this { return this.op(0xbd00 | regs); } // into PC
  /** Any other instruction, by its bits. */
  op16(x: number): this { return this.op(x); }
  wfi(): this { return this.op(0xbf30); }
  cpsid(): this { return this.op(0xb672); }
  cpsie(): this { return this.op(0xb662); }
  bkpt(n: number): this { return this.op(0xbe00 | n); }
  blx(m: Reg): this { return this.op(0x4780 | (m << 3)); }
  private branch(name: string, bits: number, make: (o: number) => number): this {
    return this.op((at) => {
      const o = (this.to(name) - at - 4) / 2;
      if (o < -(1 << (bits - 1)) || o >= 1 << (bits - 1)) throw new Error(`${name} is too far away`);
      return make(o);
    });
  }
  b(name: string): this { return this.branch(name, 11, (o) => 0xe000 | (o & 0x7ff)); }
  beq(name: string): this { return this.branch(name, 8, (o) => 0xd000 | (o & 0xff)); }
  bne(name: string): this { return this.branch(name, 8, (o) => 0xd100 | (o & 0xff)); }
  bl(name: string): this {
    const o = (at: number) => (this.to(name) - at - 4) / 2;
    this.op((at) => 0xf000 | ((o(at) < 0 ? 1 : 0) << 10) | ((o(at) >> 11) & 0x3ff));
    return this.op((at) => {
      const x = o(at - 2), s = x < 0 ? 1 : 0, j1 = ((x >> 22) & 1) ^ s ^ 1, j2 = ((x >> 21) & 1) ^ s ^ 1;
      return 0xd000 | (j1 << 13) | (j2 << 11) | (x & 0x7ff);
    });
  }
  address(name: string): number {
    return this.base + this.to(name) + 1;
  }
  bytes(): Uint8Array {
    if (this.out.length % 2) this.op(0xbf00);
    let at = this.out.length * 2;
    for (const p of this.pool) (this.where.set(p, at), (at += 4));
    const d = new DataView(new ArrayBuffer(at));
    this.out.forEach((x, i) => d.setUint16(i * 2, typeof x === "number" ? x : x(i * 2), true));
    for (const p of this.pool) d.setUint32(this.where.get(p)!, typeof p.value === "string" ? this.address(p.value) : p.value, true);
    return new Uint8Array(d.buffer);
  }
}
