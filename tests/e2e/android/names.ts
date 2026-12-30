/**
 * The names an emulated phone may know (app.ts): qixi.test and other.test are this computer (10.0.2.2, as the emulator calls
 * it), and nothing else exists. So the app can't reach the real app.qixi.app, which it opens by itself. A small DNS server.
 */
import { createSocket, type Socket } from "node:dgram";

const HERE = new Set(["qixi.test", "other.test"]);

export async function onlyTestNames(port = 53): Promise<Socket> {
  const s = createSocket("udp4");
  s.on("message", (q, from) => {
    // Header (12 bytes), then the name as length and letters, then type and class.
    let at = 12;
    const labels: string[] = [];
    while (at < q.length && q[at]! > 0) {
      labels.push(q.toString("latin1", at + 1, at + 1 + q[at]!));
      at += q[at]! + 1;
    }
    const end = at + 5;
    if (end > q.length) return;
    const known = HERE.has(labels.join(".").toLowerCase()), a = known && q.readUInt16BE(at + 1) === 1;
    const head = Buffer.alloc(12);
    q.copy(head, 0, 0, 2);
    head.writeUInt16BE(known ? 0x8180 : 0x8183, 2); // no such name, for all others
    head.writeUInt16BE(1, 4);
    head.writeUInt16BE(a ? 1 : 0, 6);
    const answer = a ? Buffer.from([0xc0, 0x0c, 0, 1, 0, 1, 0, 0, 0, 5, 0, 4, 10, 0, 2, 2]) : Buffer.alloc(0);
    s.send(Buffer.concat([head, q.subarray(12, end), answer]), from.port, from.address);
  });
  await new Promise<void>((ok, no) => s.once("error", no).bind(port, "127.0.0.1", ok));
  return s;
}
