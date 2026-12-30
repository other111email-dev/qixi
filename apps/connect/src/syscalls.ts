/**
 * What a program inside the wall may not ask Linux for (Qixi Q0271), as the filter that bubblewrap hands to the kernel
 * (`--seccomp`). The network has to stay open for it, and with the network come the "abstract" sockets of the desktop:
 * they have no place among the files, so no hidden folder hides them, and an X server may let in who comes that way.
 *
 * So: new sockets for the internet only (and netlink, which programs ask for the network's state); pairs of connected
 * ones as before, but not of datagrams, which can be pointed at another address afterwards; no io_uring, which opens
 * sockets without asking for one; and only this computer's own kind of system calls, since the numbers differ in others.
 *
 * Numbers: linux/audit.h, linux/seccomp.h, linux/bpf_common.h, asm/unistd_64.h, asm-generic/unistd.h.
 */
const ARCH = {
  x64: { audit: 0xc000003e, socket: 41, socketpair: 53, x32: true },
  arm64: { audit: 0xc00000b7, socket: 198, socketpair: 199, x32: false },
} as const;
/** A refused kind of socket is said not to exist: musl's own look for a name service goes on without one then. */
const IO_URING_SETUP = 425, EPERM = 1, EAFNOSUPPORT = 97;
const LOAD = 0x20, EQUAL = 0x15, AT_LEAST = 0x35, AND = 0x54, RETURN = 0x06;
const ALLOW = 0x7fff0000, REFUSE = 0x00050000;
/** Places in the kernel's `struct seccomp_data`; both kinds of computer have the low half of an argument first. */
const NUMBER = 0, KIND = 4, ARG0 = 16, ARG1 = 24;
const AF = { inet: 2, inet6: 10, netlink: 16 }, SOCK = { stream: 1, seqpacket: 5 };

/** One step: what to do, how far to jump when it is so and when not, a number. */
type Step = [code: number, yes: number, no: number, k: number];

/** The filter; undefined for a kind of computer that it isn't written for: then nothing may be started. */
export function socketFilter(arch: string): Buffer | undefined {
  const a = arch === "x64" || arch === "arm64" ? ARCH[arch] : undefined;
  if (!a) return undefined;
  // Named places instead of counted ones; every jump goes forward.
  const steps: ([number, string, string, number] | string)[] = [
    [LOAD, "", "", KIND], [EQUAL, "", "refuse", a.audit],
    [LOAD, "", "", NUMBER],
    ...(a.x32 ? [[AT_LEAST, "refuse", "", 0x40000000] as [number, string, string, number]] : []),
    [EQUAL, "refuse", "", IO_URING_SETUP],
    [EQUAL, "socket", "", a.socket], [EQUAL, "pair", "allow", a.socketpair],
    "socket", [LOAD, "", "", ARG0], [EQUAL, "allow", "", AF.inet], [EQUAL, "allow", "", AF.inet6], [EQUAL, "allow", "no kind", AF.netlink],
    // The kind is the low four bits; above them are flags.
    "pair", [LOAD, "", "", ARG1], [AND, "", "", 0xf], [EQUAL, "allow", "", SOCK.stream], [EQUAL, "allow", "refuse", SOCK.seqpacket],
    "allow", [RETURN, "", "", ALLOW],
    "refuse", [RETURN, "", "", REFUSE | EPERM],
    "no kind", [RETURN, "", "", REFUSE | EAFNOSUPPORT],
  ];
  const at = new Map<string, number>();
  let n = 0;
  for (const s of steps) if (typeof s === "string") at.set(s, n);
  else n++;
  const out: Step[] = [];
  for (const s of steps) if (typeof s !== "string") {
    const to = (name: string) => (name ? at.get(name)! - out.length - 1 : 0);
    out.push([s[0], to(s[1]), to(s[2]), s[3]]);
  }
  const b = Buffer.alloc(out.length * 8);
  out.forEach(([code, yes, no, k], i) => {
    b.writeUInt16LE(code, i * 8);
    b.writeUInt8(yes, i * 8 + 2);
    b.writeUInt8(no, i * 8 + 3);
    b.writeUInt32LE(k, i * 8 + 4);
  });
  return b;
}
