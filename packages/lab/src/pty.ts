/**
 * A virtual serial pair for simulated serial devices (D0118): Zhinü opens one
 * end (a /dev/pts/N path, set up with stty like a real port), the simulated
 * instrument or DUT talks through the other. Node has no pty master without
 * a native module, so a tiny relay holds it: python3's standard library
 * (pty + select), or socat when python3 is missing. Neither is a dependency
 * of Zhinü; only simulated serial devices need one (Linux).
 */
import { type ChildProcess, spawn } from "node:child_process";

const RELAY = `
import os, pty, select, sys, tty
m, s = pty.openpty()
tty.setraw(s)
os.write(1, (os.ttyname(s) + "\\n").encode())
while True:
    r, _, _ = select.select([m, 0], [], [])
    if m in r:
        try:
            d = os.read(m, 65536)
        except OSError:
            d = b""
        if d:
            os.write(1, d)
    if 0 in r:
        d = os.read(0, 65536)
        if not d:
            break
        os.write(m, d)
`;

export interface PtyPair {
  /** The end a serial port setting points at, e.g. /dev/pts/7. */
  path: string;
  /** The simulated device's end. */
  onData(fn: (d: Uint8Array) => void): void;
  write(d: string | Uint8Array): void;
  close(): Promise<void>;
}

export async function openPtyPair(): Promise<PtyPair> {
  if (process.platform !== "linux") throw new Error("Simulated serial devices need Linux (a pty pair)");
  try {
    return await viaPython();
  } catch (e) {
    try {
      return await viaSocat();
    } catch {
      throw new Error(`A simulated serial device needs python3 or socat for its virtual port (${(e as Error).message})`);
    }
  }
}

function wrap(p: ChildProcess, path: string, first: Buffer): PtyPair {
  const listeners: ((d: Uint8Array) => void)[] = [];
  const pendingFirst = first.length ? [new Uint8Array(first)] : [];
  p.stdout!.on("data", (d: Buffer) => {
    for (const l of listeners) l(new Uint8Array(d));
  });
  p.stdin!.on("error", () => undefined);
  return {
    path,
    onData(fn) {
      listeners.push(fn);
      for (const d of pendingFirst.splice(0)) fn(d);
    },
    write(d) {
      if (!p.killed && p.stdin!.writable) p.stdin!.write(d);
    },
    close: () =>
      new Promise((res) => {
        if (p.exitCode !== null) return res();
        p.once("exit", () => res());
        p.kill();
      }),
  };
}

function viaPython(): Promise<PtyPair> {
  return new Promise((resolve, reject) => {
    const p = spawn("python3", ["-I", "-c", RELAY], { stdio: ["pipe", "pipe", "ignore"] });
    let head = Buffer.alloc(0);
    const onData = (d: Buffer) => {
      head = Buffer.concat([head, d]);
      const i = head.indexOf(10);
      if (i < 0) return;
      p.stdout!.off("data", onData);
      resolve(wrap(p, head.subarray(0, i).toString().trim(), head.subarray(i + 1)));
    };
    p.stdout!.on("data", onData);
    p.once("error", reject);
    p.once("exit", (c) => reject(new Error(`python3 relay exited (${c})`)));
  });
}

function viaSocat(): Promise<PtyPair> {
  return new Promise((resolve, reject) => {
    const p = spawn("socat", ["-d", "-d", "pty,raw,echo=0", "STDIO"], { stdio: ["pipe", "pipe", "pipe"] });
    let err = "";
    p.stderr!.on("data", (d: Buffer) => {
      err += d.toString();
      const m = /PTY is (\S+)/.exec(err);
      if (m) resolve(wrap(p, m[1]!, Buffer.alloc(0)));
    });
    p.once("error", reject);
    p.once("exit", (c) => reject(new Error(`socat exited (${c})`)));
  });
}
