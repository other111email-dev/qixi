/**
 * The system calls a program in the simulation box can't make (Q0095): a classic BPF program for bubblewrap's `--seccomp`,
 * put together here so that nothing has to be installed for it. What isn't named is allowed: ngspice, Python, Node and a
 * person's own programs all run. Refused is what a circuit never needs and what reaches far into the kernel, or keeps
 * memory where no limit counts it.
 *
 * Numbers: Linux's arch/x86/entry/syscalls/syscall_64.tbl and include/uapi/asm-generic/unistd.h (arm64), checked against
 * this computer's headers by a test. Another processor gets no filter; the box is then bubblewrap's alone.
 */
import { arch } from "node:os";

/** name: [x86-64, arm64] */
export const REFUSED: Record<string, [number, number]> = {
  // Another user namespace gives a program rights over the kernel that it doesn't have outside.
  unshare: [272, 97], setns: [308, 268], mount: [165, 40], umount2: [166, 39], pivot_root: [155, 41], chroot: [161, 51],
  open_tree: [428, 428], move_mount: [429, 429], fsopen: [430, 430], fsconfig: [431, 431], fsmount: [432, 432], fspick: [433, 433], mount_setattr: [442, 442],
  ptrace: [101, 117], process_vm_readv: [310, 270], process_vm_writev: [311, 271], kcmp: [312, 272], pidfd_getfd: [438, 438],
  bpf: [321, 280], perf_event_open: [298, 241], userfaultfd: [323, 282],
  io_uring_setup: [425, 425], io_uring_enter: [426, 426], io_uring_register: [427, 427],
  add_key: [248, 217], request_key: [249, 218], keyctl: [250, 219],
  kexec_load: [246, 104], init_module: [175, 105], finit_module: [313, 273], syslog: [103, 116], quotactl: [179, 60],
  // No network is there; without sockets there is none of its code either. And a socket (a pair, or the run's own output)
  // can carry open files, where no list shows them. Node talks to the programs it starts over such pairs, so in the box it
  // can't start any; none of Qixi's helpers does.
  socket: [41, 198], socketpair: [53, 199], sendmsg: [46, 211], sendmmsg: [307, 269],
  // Memory that belongs to no program.
  memfd_create: [319, 279], memfd_secret: [447, 447], shmget: [29, 194], msgget: [68, 186], semget: [64, 190], mq_open: [240, 180],
};
/** Its flags are in memory, where a filter can't look: "no such call" makes the C library use `clone`. */
const CLONE3 = 435;
const CLONE: [number, number] = [56, 220];
const CLONE_NEWUSER = 0x10000000, CLONE_THREAD = 0x10000, CLONE_FILES = 0x400;
/** Memory shared with programs that may come: whole in the kernel while one page of it is mapped, and in no sum of it. */
const MMAP: [number, number] = [9, 222], MAP_SHARED = 1, MAP_ANONYMOUS = 0x20;
/** It can give one thread open files of its own, where the look at what a run holds (box.ts) wouldn't find them. */
const CLOSE_RANGE = 436, CLOSE_RANGE_UNSHARE = 2;
const EPERM = 1, ENOSYS = 38;

const LD = 0x20, JEQ = 0x15, JGE = 0x35, JSET = 0x45, RET = 0x06;
const ALLOW = 0x7fff0000, ERRNO = 0x00050000, KILL = 0x80000000;

/** The filter as the kernel reads it (struct sock_filter, 8 bytes each); undefined for a processor it isn't written for. */
export function syscallFilter(cpu: string = arch()): Buffer | undefined {
  const at = cpu === "x64" ? 0 : cpu === "arm64" ? 1 : undefined;
  if (at === undefined) return undefined;
  const audit = at === 0 ? 0xc000003e : 0xc00000b7;
  const p: [number, number, number, number][] = [
    [LD, 0, 0, 4], // which processor's calls: a 32-bit one's have other numbers
    [JEQ, 1, 0, audit],
    [RET, 0, 0, KILL],
    [LD, 0, 0, 0],
    ...(at === 0 ? ([[JGE, 0, 1, 0x40000000], [RET, 0, 0, KILL]] as [number, number, number, number][]) : []), // x32's
    [JEQ, 0, 1, CLONE3],
    [RET, 0, 0, ERRNO | ENOSYS],
    ...Object.values(REFUSED).flatMap((n): [number, number, number, number][] => [[JEQ, 0, 1, n[at]!], [RET, 0, 0, ERRNO | EPERM]]),
    [JEQ, 0, 5, MMAP[at]!],
    [LD, 0, 0, 40], // its fourth argument
    [JSET, 0, 2, MAP_SHARED],
    [JSET, 0, 1, MAP_ANONYMOUS],
    [RET, 0, 0, ERRNO | EPERM],
    [LD, 0, 0, 0],
    [JEQ, 0, 3, CLOSE_RANGE],
    [LD, 0, 0, 32], // its third argument
    [JSET, 0, 1, CLOSE_RANGE_UNSHARE],
    [RET, 0, 0, ERRNO | EPERM],
    [LD, 0, 0, 0],
    [JEQ, 0, 5, CLONE[at]!],
    [LD, 0, 0, 16], // clone's first argument, its low half
    [JSET, 2, 0, CLONE_NEWUSER],
    [JSET, 0, 2, CLONE_THREAD], // a thread shares its program's open files
    [JSET, 1, 0, CLONE_FILES],
    [RET, 0, 0, ERRNO | EPERM],
    [RET, 0, 0, ALLOW],
  ];
  const b = Buffer.alloc(p.length * 8);
  p.forEach(([code, jt, jf, k], i) => {
    b.writeUInt16LE(code, i * 8);
    b.writeUInt8(jt, i * 8 + 2);
    b.writeUInt8(jf, i * 8 + 3);
    b.writeUInt32LE(k >>> 0, i * 8 + 4);
  });
  return b;
}
