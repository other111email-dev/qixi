/**
 * The line between the front and a process that systemd started (Q0144): a Unix socket, one JSON message to a line. A process that Node started
 * has Node's own (child.ts, below). Neither side believes that the other keeps to the form: what isn't a message ends the line.
 */
import type { ChildProcess } from "node:child_process";
import type { Socket } from "node:net";

export interface Line<Out, In> {
  /** Settles when it is on its way, or nobody is there any more. */
  send(m: Out): Promise<void>;
  on(heard: (m: In) => void): void;
}

/** From a process to the front: an answer is a few names and notes. Chosen, far above it. */
export const MOST_BYTES = 1024 * 1024;

export function lineOver<Out, In extends { say: string }>(socket: Socket, most = MOST_BYTES): Line<Out, In> {
  const heard: ((m: In) => void)[] = [], early: In[] = [];
  let parts: Buffer[] = [], size = 0;
  socket.on("error", () => socket.destroy());
  socket.on("data", (chunk: Buffer) => {
    let from = 0;
    for (let to = chunk.indexOf(10); to >= 0; to = chunk.indexOf(10, from)) {
      const text = Buffer.concat([...parts, chunk.subarray(from, to)]).toString("utf8");
      parts = [], size = 0, from = to + 1;
      let m: In;
      try {
        m = JSON.parse(text) as In;
        if (typeof m?.say !== "string") throw new Error("not a message");
      } catch {
        return void socket.destroy();
      }
      try { // what it says may have any form: a mistake over it ends this line, never the front
        if (heard.length) for (const h of [...heard]) h(m);
        else early.push(m);
      } catch {
        return void socket.destroy();
      }
    }
    if (from < chunk.length) parts.push(chunk.subarray(from)), (size += chunk.length - from);
    if (size > most) socket.destroy();
  });
  return {
    send: (m) => new Promise((ok) => (socket.writable ? void socket.write(`${JSON.stringify(m)}\n`, () => ok()) : ok())),
    on(h) {
      heard.push(h);
      for (const m of early.splice(0)) h(m);
    },
  };
}

/** Node's own line to a program it started. */
export const lineToChild = <Out, In>(child: ChildProcess): Line<Out, In> => ({
  send: (m) => new Promise((ok) => (child.connected ? void child.send(m as object, () => ok()) : ok())),
  on: (h) => void child.on("message", (m) => h(m as In)),
});
