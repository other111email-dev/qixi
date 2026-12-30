import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync } from "node:fs";
import { createServer as https } from "node:https";
import { connect, createServer, type AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vitest";
import type { ConnectSaid } from "../../../packages/core/src/connect-protocol.ts";
import { computer } from "../test/stand-ins.ts";
import { codex } from "./codex.ts";
import { socketFilter } from "./syscalls.ts";
import { wallWorks } from "./wall.ts";

/** What the kernel would do with the filter: the few steps that it uses. */
function verdict(filter: Buffer, kind: number, number: number, ...args: number[]): "allow" | "refuse" | "no such kind" {
  const data = Buffer.alloc(64);
  data.writeUInt32LE(number, 0);
  data.writeUInt32LE(kind, 4);
  args.forEach((a, i) => data.writeUInt32LE(a, 16 + 8 * i));
  let a = 0;
  for (let i = 0; i < filter.length / 8; i++) {
    const code = filter.readUInt16LE(i * 8), yes = filter[i * 8 + 2]!, no = filter[i * 8 + 3]!, k = filter.readUInt32LE(i * 8 + 4);
    if (code === 0x20) a = data.readUInt32LE(k);
    else if (code === 0x54) a = (a & k) >>> 0;
    else if (code === 0x15) i += a === k ? yes : no;
    else if (code === 0x35) i += a >= k ? yes : no;
    else if (code === 0x06) {
      if (k === 0x7fff0000) return "allow";
      if (k === 0x00050001) return "refuse";
      if (k === 0x00050061) return "no such kind";
      throw new Error(`Unknown end ${k}`);
    }
    else throw new Error(`Unknown step ${code}`);
  }
  throw new Error("The filter has no end");
}
const X86_64 = 0xc000003e, ARM64 = 0xc00000b7, I386 = 0x40000003, ARM = 0x40000028;

for (const [arch, kind, others, socket, pair] of [["x64", X86_64, [I386, ARM64], 41, 53], ["arm64", ARM64, [ARM, X86_64], 198, 199]] as const) {
  it(`the filter on ${arch}: sockets of the internet, and nothing else that leads out`, () => {
    const f = socketFilter(arch)!, v = (...n: [number, ...number[]]) => verdict(f, kind, ...n);
    for (const family of [2, 10, 16]) expect(v(socket, family, 1)).toBe("allow");
    for (const family of [0, 1, 3, 17, 31, 38, 40]) expect(v(socket, family, 1), String(family)).toBe("no such kind");
    for (const type of [1, 5, 1 | 0o2000000 | 0o4000]) expect(v(pair, 1, type)).toBe("allow");
    for (const type of [2, 3, 2 | 0o2000000]) expect(v(pair, 1, type)).toBe("refuse");
    expect(v(425)).toBe("refuse");
    for (const n of [0, 1, 59, 221, 435]) expect(v(n, 1, 2)).toBe("allow");
    for (const o of others) expect(verdict(f, o, 0)).toBe("refuse");
    if (arch === "x64") expect(v(0x40000000 + 41, 2, 1)).toBe("refuse");
  });
}
it("no filter for another kind of computer", () => expect(socketFilter("riscv64")).toBeUndefined());

const open = (path: string) => new Promise<boolean>((r) => {
  const c = connect({ path });
  c.on("connect", () => (c.destroy(), r(true))).on("error", () => r(false));
});

it.skipIf(!wallWorks().ok)("codex: the desktop's abstract sockets and X are shut from inside, HTTPS and names work", { timeout: 60_000 }, async () => {
  const dir = mkdtempSync(join(tmpdir(), "zhinu-connect-")), key = join(dir, "key.pem"), cert = join(dir, "cert.pem");
  expect(spawnSync("openssl", ["req", "-x509", "-newkey", "rsa:2048", "-nodes", "-subj", "/CN=localhost", "-days", "2", "-keyout", key, "-out", cert]).status).toBe(0);
  const web = https({ key: readFileSync(key), cert: readFileSync(cert) }, (_q, r) => void r.end("ok")), own = `zhinu-connect-${process.pid}`, desktop = createServer((c) => void c.end());
  await new Promise<void>((r) => web.listen(0, "127.0.0.1", r));
  await new Promise<void>((r) => desktop.listen(`\0${own}`, r));
  try {
    expect(await open(`\0${own}`)).toBe(true); // From outside it is open, so the test means something.
    const said: ConnectSaid[] = [];
    const end = await codex.ask(computer(), { text: `doors ${own} ${(web.address() as AddressInfo).port}`, qixi: { mcp: "https://q.test/mcp", key: "made-up-key-000000" }, ms: 30_000, signal: new AbortController().signal, say: (s) => said.push(s) });
    expect(end).toEqual({ type: "done" });
    const seen = JSON.parse(said.flatMap((s) => (s.type === "text" ? [s.text] : [])).join(""));
    expect(seen).toEqual({ own: "EAFNOSUPPORT", x: "EAFNOSUPPORT", name: "found", https: 200, status: "2", fds: [], first: 1 });
  } finally {
    web.close();
    desktop.close();
  }
});
