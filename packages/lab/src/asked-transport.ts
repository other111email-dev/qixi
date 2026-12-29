/**
 * A transport whose instrument is somewhere else (Qixi Q0116): each command goes to whoever holds it (a person's browser
 * tab) and one whole answer comes back. No bytes of USB here: the holder speaks to the device and hands over messages.
 * What comes back is somebody else's input: its size and kind are checked by `ask` (packages/server/src/lab-shared.ts)
 * before it gets here, its contents by the driver.
 */
import { blockSize, decodeBlock } from "./scpi.ts";
import type { Transport } from "./transport.ts";

export interface Asker {
  write(cmd: string): Promise<void>;
  text(cmd: string): Promise<string>;
  bytes(cmd: string): Promise<Uint8Array>;
}

export class AskedTransport implements Transport {
  readonly label: string;
  private readonly to: Asker;
  constructor(to: Asker, label: string) {
    this.to = to;
    this.label = label;
  }
  write(cmd: string): Promise<void> {
    return this.to.write(cmd);
  }
  async query(cmd: string): Promise<string> {
    return (await this.to.text(cmd)).replace(/[\r\n]+$/, "");
  }
  async queryBlock(cmd: string): Promise<Uint8Array> {
    const b = await this.to.bytes(cmd);
    const size = b[0] === 35 ? blockSize(b) : undefined;
    if (size === undefined || b.length < size) throw new Error(`${this.label}: the answer to "${cmd}" isn't a whole block`);
    return decodeBlock(b).slice();
  }
  /** The holder gives whole messages, so where it ends is known; `sizeOf` still catches one that was cut short. */
  async queryMessage(cmd: string, sizeOf: (sofar: Uint8Array) => number | undefined): Promise<Uint8Array> {
    const b = await this.to.bytes(cmd);
    const size = sizeOf(b);
    if (size === undefined || b.length < size) throw new Error(`${this.label}: the answer to "${cmd}" stopped part-way`);
    return b.slice(0, size);
  }
  async close(): Promise<void> {}
}
