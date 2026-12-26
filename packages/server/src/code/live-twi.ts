/**
 * The ATmega328P's I2C hardware (Arduino's Wire) in a live run (D0542): it moves SDA and SCL in the quick circuit and
 * reads them back, so whatever is on those two pins there answers by its own data sheet, and nothing answers when a wire is
 * missing. As the bus's one master: the chip as a slave, and losing the bus to another master, aren't simulated.
 *
 * Datasheet DS40002061B, §22 "2-wire Serial Interface": the registers (§22.9), the bit rate (§22.5.2), the status codes
 * (tables 22-2 and 22-3), and that TWEN takes both pins from the port, whatever their direction, and leaves it only their
 * pull-ups (§22.5.1, §14.3.2 table 14-7). The registers are done here and not by avr8js' AVRTWI: that one stands still for good after
 * a NACK the program doesn't look at, loses a START written while a STOP goes out, and lets a program write the status bits.
 *
 * What it keeps is plain numbers, and its clock events are `step` itself, so a run can go back.
 */
import { type CPU, PinState, twiConfig } from "avr8js";
import { i2cAddress } from "@zhinu/core";

const TWINT = 0x80, TWEA = 0x40, TWSTA = 0x20, TWSTO = 0x10, TWEN = 0x04;
const { TWCR, TWSR, TWDR, TWBR } = twiConfig;
const SDA = 4, SCL = 5;
/** Status codes: bus let go, START, repeated START, and the acknowledge (+0) or not (+8) of an address or a byte. */
const FREE = 0xf8, STARTED = 0x08, AGAIN = 0x10, CALLED_W = 0x18, SENT = 0x28, CALLED_R = 0x40, GOT = 0x50;
const NACK_W = CALLED_W + 8;
/** What it is doing. */
const NONE = 0, START = 1, STOP = 2, SEND = 3, READ = 4;
/** Calls nobody answered before it is said, when the program stops there each time: one that looks for addresses asks each once. Choice. */
const SAID = 8;
const INTERRUPT: Parameters<CPU["setInterruptFlag"]>[0] = { address: twiConfig.twiInterrupt, flagRegister: TWCR, flagMask: TWINT, enableRegister: TWCR, enableMask: 0x01, constant: true };

export class LiveTwi {
  /** Each line is held low, or let go. */
  private sda = 0;
  private scl = 0;
  /** What each line was seen as last, by bit of port C: 1 high. */
  private seen4 = 0;
  private seen5 = 0;
  private doing = NONE;
  private at = 0;
  private byte = 0;
  private ack = 0;
  /** The byte being sent is an address; the last one that was. */
  private calls = 0;
  private address = 0;
  /** A START was written while a STOP goes out, or together with it. */
  private next = 0;
  private stuck = 0;
  private ended = FREE;
  private readonly unanswered = new Uint8Array(128);
  private readonly cpu: CPU;
  private readonly bus: { /** The pins changed. */ moved(): void; /** A pin of port C in the circuit now: high, low, or between (undefined). */ level(bit: number): boolean | undefined; note(text: string): void };

  constructor(cpu: CPU, bus: LiveTwi["bus"]) {
    this.cpu = cpu;
    this.bus = bus;
    this.reset();
    cpu.writeHooks[TWCR] = (value) => (this.control(value), true);
    // Only the prescaler can be written (§22.9.3).
    cpu.writeHooks[TWSR] = (value) => ((cpu.data[TWSR] = (cpu.data[TWSR]! & 0xf8) | (value & 3)), true);
  }

  /** As after power or a watchdog reset (§22.9): writing 0 to TWCR, as a program would, leaves its flag up. */
  reset(): void {
    const { cpu } = this;
    cpu.clearInterrupt(INTERRUPT);
    cpu.clearClockEvent(this.step);
    this.sda = this.scl = this.doing = this.at = this.next = 0;
    cpu.data[TWCR] = 0;
    cpu.data[TWSR] = 0;
    cpu.data[TWDR] = 0xff;
    this.status = FREE;
  }

  /** What the last step ended with. TWSR has it only while the flag is up, and F8 while a step runs ("no relevant state information available"). */
  private get status(): number {
    return this.ended;
  }
  private set status(v: number) {
    this.ended = v;
    this.tell(v);
  }
  private tell(v: number): void {
    this.cpu.data[TWSR] = (this.cpu.data[TWSR]! & 3) | v;
  }

  private control(value: number): void {
    const { cpu } = this, was = cpu.data[TWCR]!;
    // A one written to TWINT clears it and starts the next step; a zero leaves it as it is (§22.9.2).
    cpu.data[TWCR] = (value & 0x75) | (value & TWINT ? 0 : was & TWINT);
    if (value & TWINT) cpu.clearInterrupt(INTERRUPT);
    cpu.updateInterruptEnable(INTERRUPT, value);
    if ((was ^ value) & TWEN) {
      if (!(value & TWEN)) {
        // Switched off: whatever was going on ends, and the port has its pins again.
        cpu.clearClockEvent(this.step);
        this.sda = this.scl = this.doing = this.at = this.next = 0;
        this.status = FREE;
      }
      this.bus.moved();
    }
    if (!(value & TWINT) || !(value & TWEN)) return;
    if (this.doing !== NONE) {
      if (this.doing === STOP && value & TWSTA) this.next = 1;
      return;
    }
    const { status } = this;
    if (value & TWSTO) {
      this.next = value & TWSTA ? 1 : 0;
      this.go(STOP);
    } else if (value & TWSTA) this.go(START);
    else if (status === STARTED || status === AGAIN) this.send(cpu.data[TWDR]!, 1);
    else if (status === CALLED_R || status === GOT || status === CALLED_R + 8 || status === GOT + 8) {
      // After a NACK the table has only START and STOP: it goes on reading a bus nobody drives. Choice.
      if (status === CALLED_R + 8) this.unheard(this.address);
      this.byte = 0;
      this.ack = value & TWEA ? 1 : 0;
      this.go(READ);
    } else if (status !== FREE) {
      // Also after a NACK: "Data byte will be transmitted" (table 22-2, 0x20 and 0x30).
      if (status === NACK_W) this.unheard(this.address);
      this.send(cpu.data[TWDR]!, 0);
    }
  }
  /** A step is over: its status, and the flag. */
  private done(status: number): void {
    this.doing = NONE;
    this.status = status;
    this.cpu.setInterruptFlag(INTERRUPT);
  }

  /** What a pin of port C is while the hardware has it: held low, or let go with the port's pull-up; undefined: it isn't its. */
  pin(bit: number): PinState | undefined {
    if ((bit !== SDA && bit !== SCL) || !(this.cpu.data[TWCR]! & TWEN)) return undefined;
    if (bit === SDA ? this.sda : this.scl) return PinState.Low;
    return this.cpu.data[0x28]! & (1 << bit) ? PinState.InputPullUp : PinState.Input;
  }

  private send(byte: number, calls: number): void {
    this.byte = byte;
    this.calls = calls;
    this.go(SEND);
  }
  private go(what: number): void {
    this.doing = what;
    this.tell(FREE);
    this.at = 0;
    this.stuck = 0;
    this.step();
  }
  /** Half a clock of the bus (cycles). */
  private get half(): number {
    const { data } = this.cpu;
    return 8 + data[TWBR]! * 4 ** (data[TWSR]! & 3);
  }
  private after(cycles = this.half): void {
    this.cpu.addClockEvent(this.step, cycles);
  }
  private lines(sda: number, scl: number): void {
    if (sda === this.sda && scl === this.scl) return;
    this.sda = sda;
    this.scl = scl;
    this.bus.moved();
  }
  private high(line: number): boolean {
    const v = this.bus.level(line);
    if (line === SDA) return (this.seen4 = v === undefined ? this.seen4 : v ? 1 : 0) === 1;
    return (this.seen5 = v === undefined ? this.seen5 : v ? 1 : 0) === 1;
  }
  /** It let go of a line and waits until it is high, as the hardware does. */
  private waits(line: number): boolean {
    if (this.high(line)) return false;
    if (++this.stuck === 20) this.bus.note(`The I2C bus stands still: ${line === SCL ? "SCL (A5)" : "SDA (A4)"} stays low, so the program waits. Something holds it low, or it has no pull-up to 5 V.`);
    // As often as it matters: a stuck bus must not slow the run.
    this.after(this.stuck < 20 ? this.half : 1600);
    return true;
  }

  private readonly step = (): void => {
    if (this.doing === START || this.doing === STOP) {
      // SDA goes down (start) or up (stop) while SCL is high; a start in a transfer lets SDA go first.
      const start = this.doing === START;
      if (this.at === 0) this.lines(start ? 0 : 1, this.scl);
      else if (this.at === 1) this.lines(this.sda, 0);
      else if (this.at === 2) {
        if (this.waits(SCL) || (start && this.waits(SDA))) return;
        this.lines(start ? 1 : 0, 0);
      } else {
        if (start) {
          this.lines(1, 1);
          return this.done(this.status === FREE ? STARTED : AGAIN);
        }
        // TWSTO clears itself, and no flag says that the STOP is out (§22.9.2).
        this.cpu.data[TWCR]! &= ~TWSTO;
        this.status = FREE;
        this.doing = NONE;
        if (this.next) {
          this.next = 0;
          this.go(START);
        }
        return;
      }
      this.at++;
      return this.after();
    }
    // Nine clocks: eight bits, the highest first, and the acknowledge. SDA changes while SCL is low.
    const bit = this.at >> 2, phase = this.at & 3, sends = this.doing === SEND;
    if (phase === 0) this.lines(bit < 8 ? (sends && !((this.byte >> (7 - bit)) & 1) ? 1 : 0) : sends ? 0 : this.ack, 1);
    else if (phase === 1) this.lines(this.sda, 0);
    else {
      if (this.waits(SCL)) return;
      const one = this.high(SDA), no = one ? 8 : 0;
      if (!sends && bit < 8) this.byte = (this.byte << 1) | (one ? 1 : 0);
      this.lines(this.sda, 1);
      if (bit === 8) {
        if (!sends) {
          this.cpu.data[TWDR] = this.byte;
          return this.done(GOT + (this.ack ? 0 : 8));
        }
        if (!this.calls) return this.done(SENT + no);
        this.address = this.byte >> 1;
        if (!one) this.unanswered[this.address] = 255;
        else if (this.unanswered[this.address]! < SAID && ++this.unanswered[this.address]! === SAID) this.unheard(this.address);
        return this.done((this.byte & 1 ? CALLED_R : CALLED_W) + no);
      }
      this.at = (bit + 1) << 2;
      return this.step();
    }
    this.at++;
    this.after();
  };

  private unheard(a: number): void {
    this.bus.note(`The program calls I2C address ${i2cAddress(a)} and nothing answers there: check the address in the program, the wires to SDA (A4) and SCL (A5), and the part's supply and ground.`);
  }
}
