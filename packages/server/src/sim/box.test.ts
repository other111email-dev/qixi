/**
 * The simulation sandbox (Q0095), attacked: what a deck's own script, or a program in ngspice's place, may try. Each of
 * these worked before the sandbox. `sh` stands in for ngspice in most: a script that has a shell can do anything it can.
 */
import { spawn, spawnSync } from "node:child_process";
import { copyFileSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, statfsSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { arch, homedir, release, tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { allEnded, boxCommand, boxState, FREE, LIMITS, mayNotRead, NO_BOX, scratchFolders, startNgspice, threadOrder } from "./box.ts";
import { REFUSED, syscallFilter } from "./box-filter.ts";
import { BWRAP } from "../fence.ts";
import { containedCommand } from "../python/native.ts";
import { jobs } from "../jobs.ts";
import { compileVerilogA, findOpenvaf } from "./models.ts";
import { findNgspice, runDeckIn, runNgspice } from "./ngspice.ts";
import { compileVerilog } from "./verilog.ts";

process.env.ZHINU_CONFIG_DIR = mkdtempSync(join(tmpdir(), "zhinu-cfg-"));
process.env.ZHINU_CACHE_DIR = mkdtempSync(join(tmpdir(), "zhinu-cache-"));
const SECRET = "hunter2-in-the-settings";
writeFileSync(join(process.env.ZHINU_CONFIG_DIR, "keys.json"), SECRET);
process.env.QIXI_TEST_KEY = SECRET;

const box = await boxState(true);
const ng = await findNgspice(true);
const folder = () => mkdtempSync(join(tmpdir(), "zhinu-run-"));
/** With the two folders a box is made from. */
const scratch = () => {
  const dir = folder();
  for (const d of ["run", "tmp"]) mkdirSync(join(dir, d));
  return dir;
};
/** A shell script in ngspice's place, with its output. */
async function sh(script: string, o: { dir?: string; models?: string[]; helpers?: boolean; timeoutMs?: number; fileBytes?: number; addressKb?: number } = {}) {
  const dir = o.dir ?? folder();
  try {
    const r = await startNgspice({ argv: ["/bin/sh", "-c", script], own: [], timeoutMs: o.timeoutMs ?? 20_000, dir, models: o.models ?? [], job: {}, helpers: o.helpers, fileBytes: o.fileBytes, addressKb: o.addressKb });
    return { ...r, dir, out: `${r.stdout}\n${r.stderr}`, failed: "" };
  } catch (e) {
    const x = e as Error & { stdout?: string; stderr?: string };
    return { dir, out: `${x.stdout ?? ""}\n${x.stderr ?? ""}`, stdout: x.stdout ?? "", stderr: x.stderr ?? "", failed: x.message, notes: [] as string[], big: [] as string[], code: 1 };
  }
}

describe.skipIf(!box.works)("breaking out of the simulation sandbox", () => {
  it("sees no home folder, no settings or keys, no accounts, no other run", async () => {
    const other = folder();
    writeFileSync(join(other, "theirs.txt"), SECRET);
    const looks = [homedir(), process.env.ZHINU_CONFIG_DIR!, join(process.env.ZHINU_CONFIG_DIR!, "keys.json"), other, join(other, "theirs.txt"), "/etc/shadow", "/etc/group", "/etc/hosts", "/root", "/var/lib", "/var/log", "/run/user", "/run/dbus", "/sys", "/proc/self", "/home", "/dev/shm", "/dev/tty", "/dev/sda", "/opt", "/srv", "/mnt", "/media", import.meta.dirname];
    const r = await sh(looks.map((p) => `[ -e '${p}' ] && echo "SEES ${p}"`).join("\n") + `\nls -la / /tmp /dev; cat /etc/passwd '${process.env.ZHINU_CONFIG_DIR}/keys.json' '${other}/theirs.txt'; true`);
    // The folders above this run's own exist, empty but for the way down to it; none of the others does.
    expect(r.out.split("\n").filter((l) => l.startsWith("SEES"))).toEqual([]);
    expect(r.out).not.toContain(SECRET);
    expect(r.out).not.toContain("root:");
  });

  it("gets nothing of the server's environment", async () => {
    const r = await sh("env; set");
    expect(r.out).not.toContain(SECRET);
    expect(r.out).not.toMatch(/ZHINU_|QIXI_|SSH_|DBUS|XDG_/);
  });

  it("writes only in its own folder, and changes neither its inputs nor a model", async () => {
    const dir = folder(), models = folder(), model = join(models, "m.lib"), evil = join(tmpdir(), `zhinu-pwned-${process.pid}`);
    writeFileSync(join(dir, "deck.cir"), "the deck");
    writeFileSync(model, "the model");
    const r = await sh(`echo x > '${model}'; echo x > '${models}/new'; rm -f '${model}'; echo x > '${evil}'; echo x > /pwned; echo x > /usr/pwned; echo x > ../pwned; echo changed > deck.cir; chmod 777 /; echo mine > result.txt; cat '${model}'`, { dir, models: [model] });
    expect(r.out).toContain("the model");
    expect(readFileSync(model, "utf8")).toBe("the model");
    expect(readdirSync(models)).toEqual(["m.lib"]);
    expect(readFileSync(join(dir, "deck.cir"), "utf8")).toBe("the deck");
    expect(readdirSync(dir).sort()).toEqual(["deck.cir", "result.txt"]);
    for (const f of [evil, "/pwned", "/usr/pwned", join(dir, "../pwned")]) expect(existsSync(f), f).toBe(false);
  });

  it("has no network, not even this computer's", async () => {
    let calls = 0;
    const server = createServer((s) => (calls++, s.destroy()));
    await new Promise<void>((ok) => server.listen(0, "127.0.0.1", ok));
    const port = (server.address() as { port: number }).port;
    try {
      const r = await sh(`bash -c 'echo hi > /dev/tcp/127.0.0.1/${port}' && echo CONNECTED; python3 -I -c 'import socket; socket.socket(socket.AF_UNIX); print("SOCKET")'; true`);
      expect(r.out).not.toMatch(/CONNECTED|SOCKET/);
      expect(calls).toBe(0);
    } finally {
      server.close();
    }
  });

  it("sees and stops no other program", async () => {
    const r = await sh(`kill -0 ${process.pid} && echo REACHES; kill -0 ${process.ppid} && echo REACHES; ls /proc/${process.pid} && echo LISTS; true`);
    expect(r.out).not.toMatch(/REACHES|LISTS/);
    // With firmware or Verilog as without: nothing of /proc but how much memory is free.
    expect((await sh("ls -A /proc; cat /proc/self/mountinfo 2>/dev/null; true", { helpers: true })).stdout.trim()).toBe("meminfo");
  });

  it.skipIf(!syscallFilter())("can't make a sandbox of its own inside (a user namespace gives it rights over the kernel)", async () => {
    const r = await sh(`unshare -U true && echo NESTED; unshare -Ur true && echo NESTED; unshare -m true && echo NESTED; python3 -I -c '
import ctypes
libc = ctypes.CDLL(None, use_errno=True)
for flags in (0x10000000, 0x10020000):
    if libc.unshare(flags) == 0: print("NESTED")
    pid = libc.syscall(${arch() === "arm64" ? 220 : 56}, flags | 17, 0, 0, 0, 0)
    if pid == 0: libc._exit(0)
    if pid > 0: print("NESTED")
'; true`);
    expect(r.out).not.toContain("NESTED");
  });

  it("nothing it started goes on after it", async () => {
    const dir = folder();
    const r = await sh("(sleep 2; echo late > late.txt) & (setsid sleep 30 &) ; echo done", { dir });
    expect(r.stdout).toContain("done");
    await new Promise((ok) => setTimeout(ok, 2500));
    expect(readdirSync(dir)).toEqual([]);
  });

  it("a result that is a link, a pipe, a folder, or has a name of Qixi's own isn't taken", async () => {
    const dir = folder();
    const r = await sh(`ln -s /etc/passwd out.raw; ln -s '${process.env.ZHINU_CONFIG_DIR}/keys.json' digital.vcd; mkfifo pipe.txt; mkdir sub; echo x > sub/x; echo '{}' > run.json; echo do-this > CLAUDE.md; echo x > .hidden; echo x > "$(printf 'a\\033[31m')"; echo fine > ok.txt`, { dir });
    expect(readdirSync(dir)).toEqual(["ok.txt"]);
    expect(r.notes.join()).toMatch(/not kept.*out\.raw.*not a plain file/s);
    expect(r.notes.join()).not.toMatch(/\x1b/);
  });

  it("a link that takes a result's place later, and a hard link to a model, give nothing of outside", async () => {
    const dir = folder(), model = join(folder(), "m.lib");
    writeFileSync(model, "the model");
    await sh(`ln '${model}' out.raw; i=0; while [ $i -lt 200 ]; do ln -sf /etc/passwd log2.txt; rm -f log2.txt; echo x > log2.txt; i=$((i+1)); done`, { dir, models: [model] });
    for (const f of readdirSync(dir)) expect(lstatSync(join(dir, f)).isFile() && lstatSync(join(dir, f)).nlink === 1 && readFileSync(join(dir, f), "utf8").length < 20, f).toBe(true);
  });

  it("a huge result is refused by its size, also one with nothing in it", async () => {
    const real = await sh("head -c 3000000 /dev/zero > out.raw; echo after", { fileBytes: 1_000_000 });
    expect(existsSync(join(real.dir, "out.raw"))).toBe(false);
    expect(real.big.length === 1 || /SIGXFSZ/.test(real.failed)).toBe(true);
    const empty = await sh("truncate -s 100G out.raw; echo after", { fileBytes: 1_000_000 });
    expect(existsSync(join(empty.dir, "out.raw")) && lstatSync(join(empty.dir, "out.raw")).size).toBeFalsy();
  });

  it("too many files, or many files that fill the disk together, end it", async () => {
    const many = await sh("i=0; while [ $i -lt 100000 ]; do : > f$i; i=$((i+1)); done");
    expect(many.failed).toMatch(/more than 2000 files/);
    expect(readdirSync(many.dir).length).toBeLessThanOrEqual(200);
    const much = await sh("i=0; while [ $i -lt 100000 ]; do head -c 900000 /dev/zero > /tmp/f$i; sleep 0.02; i=$((i+1)); done", { fileBytes: 1_000_000 });
    expect(much.failed).toMatch(/wrote more than 4 MB/);
  });

  it("many files with nothing in them aren't filled by copying them, and a run stopped for its size keeps none", async () => {
    const r = await sh(`truncate -s 990000 ${Array.from({ length: 30 }, (_, i) => `s${i}`).join(" ")}`, { fileBytes: 1_000_000 });
    const kept = readdirSync(r.dir).map((f) => lstatSync(join(r.dir, f)).size);
    expect(kept.length).toBeGreaterThan(0);
    expect(kept.reduce((a, b) => a + b, 0)).toBeLessThanOrEqual(4_000_000);
    expect(`${r.notes}${r.out}`).toMatch(/all together over 4 MB/);
    const over = await sh("i=0; while [ $i -lt 30 ]; do truncate -s 990000 s$i; i=$((i+1)); done; sleep 10", { fileBytes: 1_000_000 });
    expect(over.failed).toMatch(/wrote more than 4 MB/);
    expect(readdirSync(over.dir)).toEqual([]);
    expect(over.out).toContain("its files aren't kept");
  });

  it("files that were deleted while open or mapped, and a folder nobody may look into, count too", async () => {
    const py = (code: string) => sh(`exec python3 -I -c '${code}'`, { fileBytes: 1_000_000 });
    const open = await py(`import os, time\nk = []\nfor i in range(9):\n    f = open("u", "wb"); f.write(b"1" * 990000); f.flush(); os.unlink("u"); k.append(f)\ntime.sleep(10)`);
    expect(open.failed).toMatch(/wrote more than 4 MB/);
    const mapped = await py(`import os, mmap, time\nk = []\nfor i in range(9):\n    f = open("u", "wb+"); f.write(b"1" * 990000); f.flush(); k.append(mmap.mmap(f.fileno(), 990000)); f.close(); os.unlink("u")\ntime.sleep(10)`);
    expect(mapped.failed).toMatch(/wrote more than 4 MB/);
    const closed = await sh("mkdir d; head -c 900000 /dev/zero > d/a; chmod 300 d; sleep 10", { fileBytes: 1_000_000 });
    expect(closed.failed).toMatch(/hides how much it holds/);
    const hidden = await py(`import ctypes, time\nctypes.CDLL(None).prctl(4, 0)\ntime.sleep(10)`);
    expect(hidden.failed).toMatch(/hides how much it holds/);
  }, 60_000);

  it("a program that ended and nobody asked how isn't hiding; one whose first thread ended still counts", async () => {
    const ended = await sh(`exec python3 -I -c 'import os, time\nif os.fork() == 0: os._exit(0)\ntime.sleep(1.2)'`);
    expect(ended.failed).toBe("");
    const kept = LIMITS.own.totalKb;
    LIMITS.own.totalKb = 90_000;
    try {
      const rest = await sh(`exec python3 -I -c 'import ctypes, threading, time\ndef hold():\n    time.sleep(0.5)\n    x = bytearray(b"1") * 200_000_000\n    time.sleep(8)\nthreading.Thread(target=hold).start()\nctypes.CDLL(None).syscall(${arch() === "arm64" ? 93 : 60}, 0)'`);
      expect(rest.failed).toMatch(/GB of memory/);
    } finally {
      LIMITS.own.totalKb = kept;
    }
  }, 40_000);

  it.skipIf(!syscallFilter())("no thread gets open files of its own", async () => {
    const n = arch() === "arm64" ? 220 : 56;
    // close_range(100, 200, UNSHARE); clone(THREAD | SIGHAND | VM) without FILES. An error is what it wants to see: 1, "not permitted".
    const r = await sh(`exec python3 -I -c 'import ctypes, threading\nc = ctypes.CDLL(None, use_errno=True)\nprint(c.syscall(436, 100, 200, 2), ctypes.get_errno())\nprint(c.syscall(436, 100, 200, 0), c.syscall(${n}, 0x10900, 0, 0, 0, 0), ctypes.get_errno())\nt = threading.Thread(target=lambda: print("thread")); t.start(); t.join()'`);
    expect(r.stdout.trim().split("\n")).toEqual(["-1 1", expect.stringMatching(/^(0|-1) -1 1$/), "thread"]);
  });

  it("a server's disk that is nearly full stops it", async () => {
    const kept = FREE.bytes, was = process.env.QIXI_SERVER, s = statfsSync(tmpdir());
    process.env.QIXI_SERVER = "1";
    try {
      await boxState(true);
      setTimeout(() => (FREE.bytes = s.blocks * s.bsize * 2), 300);
      expect((await sh("sleep 10")).failed).toMatch(/disk is nearly full/);
    } finally {
      FREE.bytes = kept;
      if (was === undefined) delete process.env.QIXI_SERVER;
      await boxState(true);
    }
  });

  it("a run that ends while it is looked at ends well, also on a server", async () => {
    const was = process.env.QIXI_SERVER;
    process.env.QIXI_SERVER = "1";
    try {
      await boxState(true);
      // The first look is after 150 ms, and what it finds is gone by then or not.
      const many = "i=0; while [ $i -lt 150 ]; do : > f$i; i=$((i+1)); done; ";
      for (let ms = 60; ms < 180; ms += 4) expect((await sh(`${many}sleep 0.${String(ms).padStart(3, "0")}`)).failed).toBe("");
    } finally {
      if (was === undefined) delete process.env.QIXI_SERVER;
      await boxState(true);
    }
  }, 40_000);

  it("its files are taken only when the first process of the box is gone", async () => {
    // The box says which that is, while it runs.
    let first = "";
    await startNgspice({ argv: ["/bin/sleep", "0.6"], own: [], timeoutMs: 20_000, dir: folder(), models: [], job: {}, onStart: () => void setTimeout(() => {
      const [f] = scratchFolders();
      const pid = /"child-pid":\s*(\d+)/.exec(readFileSync(join(process.env.ZHINU_CACHE_DIR!, "simulations", f!, "info"), "utf8"))![1];
      first = readFileSync(`/proc/${pid}/stat`, "utf8");
    }, 350) });
    expect(first).toMatch(/^\d+ \(bwrap\) /);
    // And that one is waited for: here a program of that name that goes on for a while.
    const dir = folder(), slow = join(dir, "bwrap"), info = join(dir, "info");
    copyFileSync("/bin/sleep", slow);
    const p = spawn(slow, ["0.5"], { stdio: "ignore" }), gone = new Promise<number>((ok) => p.once("exit", () => ok(performance.now())));
    writeFileSync(info, `{ "child-pid": ${p.pid} }`);
    await new Promise((ok) => setTimeout(ok, 100));
    const t0 = performance.now();
    expect(await allEnded(info)).toBe(true);
    expect(performance.now() - t0).toBeGreaterThan(200);
    expect(await gone).toBeGreaterThan(t0);
    expect(readFileSync(join(import.meta.dirname, "box.ts"), "utf8")).toMatch(/if \(!\(await allEnded\([^\n]+\n[^\n]*full[^\n]*\n\s*const c = await collect\(/);
  });

  it("nothing writes any more when its files are taken", async () => {
    for (let i = 0; i < 12; i++) {
      const r = await sh("for k in 1 2 3 4 5 6; do (while :; do echo x >> out$k; done) & done; sleep 0.03");
      expect(scratchFolders(), "its folder could be cleared").toEqual([]);
      expect(r.failed).toBe("");
      const pids = readdirSync("/proc").filter((p) => /^\d+$/.test(p)).filter((p) => { try { return readFileSync(`/proc/${p}/cmdline`, "utf8").includes(r.dir); } catch { return false; } });
      expect(pids).toEqual([]);
    }
  }, 40_000);

  /** Python that calls the C library: `mm(address, bytes, rights, flags, file, from)`. */
  const py = (code: string, o: Parameters<typeof sh>[1] = {}) => {
    const dir = folder();
    writeFileSync(join(dir, "t.py"), `import ctypes, mmap, os, socket, time\nc = ctypes.CDLL(None, use_errno=True)\nc.mmap.restype = ctypes.c_void_p\nc.mmap.argtypes = [ctypes.c_void_p, ctypes.c_size_t, ctypes.c_int, ctypes.c_int, ctypes.c_int, ctypes.c_long]\nc.munmap.argtypes = [ctypes.c_void_p, ctypes.c_size_t]\nmm = c.mmap\nBAD = 2**64 - 1\n${code}`);
    return sh("exec python3 -I t.py", { ...o, dir });
  };
  it.skipIf(!syscallFilter())("no memory that is shared and no way to send an open file", async () => {
    const r = await py(`print(mm(None, 4096, 3, 0x21, -1, 0) == BAD, ctypes.get_errno())
print(mm(None, 4096, 3, 0x22, -1, 0) != BAD)
f = os.open("a", os.O_CREAT | os.O_RDWR); os.truncate(f, 4096); print(mm(None, 4096, 1, 1, f, 0) != BAD)
for nr in (${arch() === "arm64" ? "199, 211, 269" : "53, 46, 307"}): print(c.syscall(nr, 1, 1, 0, 0), ctypes.get_errno())`);
    expect(r.stdout.trim().split("\n")).toEqual(["True 1", "True", "True", "-1 1", "-1 1", "-1 1"]);
    // The same memory by its other name.
    expect((await py(`f = os.open("/dev/zero", os.O_RDWR); a = mm(None, 8192, 3, 1, f, 0); c.munmap(a + 4096, 4096)\ntime.sleep(8)`)).failed).toMatch(/hides how much/);
  }, 40_000);

  it("page tables count as memory", async () => {
    const kept = LIMITS.own.totalKb;
    LIMITS.own.totalKb = 60_000;
    try {
      // 4 kB of table for each 2 MB it looks at, and nearly nothing in the other sums.
      const r = await py(`z = 60 << 30; a = mm(None, z, 1, 0x4022, -1, 0); c.madvise(ctypes.c_void_p(a), ctypes.c_size_t(z), 15)\nfor i in range(0, z, 2 << 20): ctypes.c_char.from_address(a + i).value\ntime.sleep(10)`, { helpers: true });
      expect(r.failed).toMatch(/GB of memory/);
    } finally {
      LIMITS.own.totalKb = kept;
    }
  }, 40_000);

  it("too much to look through ends it at once, and doesn't hold the server up", async () => {
    let last = performance.now(), blocked = 0;
    const t = setInterval(() => {
      const now = performance.now();
      if (now - last > 100) blocked += now - last;
      last = now;
    }, 5);
    try {
      const r = await py(`f = os.open("a", os.O_CREAT | os.O_RDWR); os.truncate(f, 4096)\nfor i in range(60000): mm(None, 4096, 1, 2, f, 0)\nprint("mapped", flush=True)\ntime.sleep(10)`);
      expect(r.failed).toMatch(/more mapped or open than Qixi can look through/);
    } finally {
      clearInterval(t);
    }
    // It was 6 of 9 seconds. Loose: other tests run beside this one.
    expect(blocked).toBeLessThan(2000);
  }, 40_000);

  it("disk space hidden from the look counts all the same", async () => {
    const o = { fileBytes: 1_000_000 };
    const deep = await py(`for i in range(25): os.mkdir("d" * 200); os.chdir("d" * 200)\nopen("f", "wb").write(b"x" * 900000)\ntime.sleep(8)`, o);
    expect(deep.failed).toMatch(/hides how much/);
    const mapped = await py(`for i in range(6):\n    f = os.open("u", os.O_CREAT | os.O_RDWR); os.write(f, b"x" * 900000); os.unlink("u"); mm(None, 4096, 1, 2, f, 0); os.close(f)\ntime.sleep(8)`, o);
    expect(mapped.failed).toMatch(/wrote more than 4 MB/);
    // One such file is no reason to stop.
    expect((await py(`f = os.open("u", os.O_CREAT | os.O_RDWR); os.write(f, b"x" * 9000); os.unlink("u"); mm(None, 4096, 1, 2, f, 0); os.close(f)\ntime.sleep(1)`, o)).failed).toBe("");
  }, 40_000);

  it("on a full disk the run that holds most is stopped, not the others, and none starts", async () => {
    const kept = FREE.bytes, was = process.env.QIXI_SERVER;
    process.env.QIXI_SERVER = "1";
    try {
      await boxState(true);
      const s = statfsSync(tmpdir());
      FREE.bytes = s.bavail * s.bsize - 60e6;
      const others = [0, 60, 120].map(async (ms) => (await new Promise((ok) => setTimeout(ok, ms)), sh("sleep 2.5; echo ok")));
      const writer = await py(`for i in range(3):\n    open("a%d" % i, "wb").write(b"x" * 40000000); time.sleep(0.1)\ntime.sleep(6)`);
      expect(writer.failed).toMatch(/disk is nearly full, and of the simulations running now it holds the most/);
      expect((await Promise.all(others)).map((r) => r.failed)).toEqual(["", "", ""]);
      FREE.bytes = s.blocks * s.bsize * 2;
      expect((await sh("echo it ran")).failed).toMatch(/wasn't started: the server's disk is nearly full/);
    } finally {
      FREE.bytes = kept;
      if (was === undefined) delete process.env.QIXI_SERVER;
      await boxState(true);
    }
  }, 40_000);

  it("on a full disk one that hides what it has is stopped, not an honest one that has less", async () => {
    const kept = FREE.bytes, was = process.env.QIXI_SERVER;
    process.env.QIXI_SERVER = "1";
    const ended: string[] = [];
    try {
      await boxState(true);
      for (let k = 0; k < 4; k++) {
        const s = statfsSync(tmpdir());
        FREE.bytes = s.bavail * s.bsize - 60e6;
        // Eight files of 9 MB with new names all the time, among so many others that a look comes too late for each.
        const ends = <T,>(p: Promise<T>) => p.then((r) => ({ ...r, at: Date.now() }));
        const [hides, honest] = await Promise.all([
          ends(py(`for i in range(600): open("d%d" % i, "w").close()\nfor i in range(8): open("r%d_0" % i, "wb").write(b"x" * 9000000)\ng = 0; e = time.time() + 5\nwhile time.time() < e:\n    for i in range(8): os.rename("r%d_%d" % (i, g), "r%d_%d" % (i, g + 1))\n    g += 1`)),
          ends(sh("head -c 12000000 /dev/zero > result; sleep 2; echo ok")),
        ]);
        // First, not alone: this computer's other programs may fill the room that is made.
        ended.push(/disk is nearly full/.test(hides.failed) && (!honest.failed || honest.at > hides.at + 1000) ? "the one that hides" : `${hides.failed} | ${honest.failed}`);
      }
    } finally {
      FREE.bytes = kept;
      if (was === undefined) delete process.env.QIXI_SERVER;
      await boxState(true);
    }
    expect(ended).toEqual(Array(4).fill("the one that hides"));
  }, 60_000);

  it("the thread that stays is looked at first, also when the numbers get a digit longer or start again", () => {
    // As Node lists them: as text. The first thread is 3459 (seen on GitHub, 2026-12-27: an honest run was stopped).
    expect(threadOrder(3459, ["10630", "10631", "3459"])).toEqual(["3459", "10630", "10631"]);
    // The first one has ended: the oldest.
    expect(threadOrder(3459, ["10630", "10631", "9001"])).toEqual(["9001", "10630", "10631"]);
    // The numbers have started again: the one that was there at the last look.
    expect(threadOrder(3459, ["60012", "700", "701"], ["60012", "650"])).toEqual(["60012", "700", "701"]);
  });

  it("threads that come and go beside one that stays, and a file written anew, are honest; where no thread stays, it hides", async () => {
    const four = `import threading\ne = time.time() + 3\nwhile time.time() < e:\n    t = [threading.Thread(target=time.sleep, args=(0.002,)) for _ in range(4)]\n    [x.start() for x in t]; [x.join() for x in t]\nprint("ok")`;
    const honest = await Promise.all(Array.from({ length: 6 }, () => py(four)));
    expect(honest.map((r) => r.failed)).toEqual(["", "", "", "", "", ""]);
    // So they are when the first thread of all has ended and another one stays.
    const other = `import threading, ctypes\ndef work():\n    e = time.time() + 3\n    while time.time() < e:\n        t = [threading.Thread(target=time.sleep, args=(0.002,)) for _ in range(4)]\n        [x.start() for x in t]; [x.join() for x in t]\n    os._exit(0)\nthreading.Thread(target=work).start()\nctypes.CDLL(None).syscall(${arch() === "arm64" ? 93 : 60}, 0)`;
    expect((await py(other)).failed).toBe("");
    // So is a result written anew by its name, again and again.
    expect((await py(`e = time.time() + 3\nwhile time.time() < e:\n    open("t", "w").write("x" * 1000); os.replace("t", "r")`)).failed).toBe("");
    // Each thread starts the next one and ends; the first one of all has ended too.
    const chain = await py(`import _thread, ctypes\nx = bytearray(b"1") * 50000000\ne = time.time() + 12\ndef hop():\n    if time.time() > e: os._exit(0)\n    _thread.start_new_thread(hop, ())\n_thread.start_new_thread(hop, ())\nctypes.CDLL(None).syscall(${arch() === "arm64" ? 93 : 60}, 0)`);
    expect(chain.failed).toMatch(/hides how much/);
  }, 60_000);

  it("memory, programs and time have an end", async () => {
    const at = await sh("ulimit -v; ulimit -f; ulimit -c; ulimit -n", { addressKb: 2_000_000 });
    expect(at.stdout.trim().split("\n").map((x) => x.trim())[0]).toBe("2000000");
    expect(at.stdout.trim().split("\n")[2]).toBe("0");
    const kept = LIMITS.own.totalKb;
    LIMITS.own.totalKb = 60_000;
    try {
      expect((await sh("python3 -I -c 'import time; x = bytearray(b\"1\") * 90_000_000; time.sleep(20)'")).failed).toMatch(/GB of memory/);
    } finally {
      LIMITS.own.totalKb = kept;
    }
    const [a = 0, b = 0] = release().split(".").map(Number);
    if (a > 5 || (a === 5 && b >= 14)) {
      const bomb = await sh("i=0; while [ $i -lt 400 ]; do sleep 5 & i=$((i+1)); done; echo ALL");
      expect(bomb.out).toMatch(/fork/i);
      expect(bomb.out).not.toContain("ALL");
    }
    expect((await sh("while :; do :; done", { timeoutMs: 1500 })).failed).toMatch(/longer than|too long|took|timed? ?out/i);
  }, 40_000);

  it("a run stopped while its sandbox is still being made ends, whenever that is", async () => {
    for (let ms = 0; ms < 24; ms++) {
      const t = Date.now();
      const r = await startNgspice({ argv: ["/bin/sleep", "8"], own: [], timeoutMs: 20_000, dir: folder(), models: [], job: {}, onStart: (id) => void setTimeout(() => jobs.cancel(id), ms) }).then(() => "ran", (e: Error) => e.message);
      expect(r, `stopped after ${ms} ms`).toMatch(/stopped/);
      expect(Date.now() - t, `stopped after ${ms} ms`).toBeLessThan(5000);
    }
  }, 60_000);

  it("leaves none of its folders behind", async () => {
    await sh("mkdir -p a/b; echo x > a/b/c; chmod 000 a/b a");
    expect(scratchFolders()).toEqual([]);
  });

  it("a model in Qixi's settings isn't shown, whoever names it", async () => {
    const f = join(process.env.ZHINU_CONFIG_DIR!, "keys.json");
    expect(mayNotRead(f)).toMatch(/settings/);
    expect((await sh("cat " + f, { models: [f] })).failed).toMatch(/settings/);
  });
});

describe.skipIf(!box.works || !ng.available)("ngspice in the sandbox", () => {
  const script = (lines: string) => `t\nV1 a 0 1\nR1 a 0 1k\n.control\nset filetype=ascii\nop\nwrite out.raw\n${lines}\n.endc\n.end\n`;
  it("a .control script reaches neither the disk nor the shell outside, and its simulation still runs", async () => {
    const dir = folder(), pwned = join(tmpdir(), `zhinu-ng-pwned-${process.pid}`);
    const r = await runDeckIn(script(`shell touch ${pwned}\nshell cat ${process.env.ZHINU_CONFIG_DIR}/keys.json /etc/passwd\n! touch ${pwned}\necho x > ${pwned}\nsource ${process.env.ZHINU_CONFIG_DIR}/keys.json\nset sourcepath = ( /etc )\nsource passwd\nshell env`), dir);
    expect(existsSync(pwned)).toBe(false);
    expect(r.log).not.toContain(SECRET);
    expect(r.log).not.toContain("root:");
    expect(r.plots[0]?.vectors.find((v) => /a/.test(v.name))?.real[0]).toBeCloseTo(1);
  });
  it("reads the models a deck names, also through each other, and no file beside them", async () => {
    const dir = folder(), lib = folder();
    writeFileSync(join(lib, "outer.lib"), `.include "inner.lib"\n`);
    writeFileSync(join(lib, "inner.lib"), ".subckt half a b\nR1 a b 1k\nR2 b 0 1k\n.ends\n");
    writeFileSync(join(lib, "beside.txt"), SECRET);
    const r = await runDeckIn(`t\nV1 a 0 1\nX1 a b half\n.include "${join(lib, "outer.lib")}"\n.control\nshell cat ${join(lib, "beside.txt")}\nset filetype=ascii\nop\nwrite out.raw\n.endc\n.end\n`, dir);
    expect(r.plots[0]?.vectors.find((v) => /\bb\b/.test(v.name))?.real[0]).toBeCloseTo(0.5);
    expect(r.log).not.toContain(SECRET);
  });
  it("a result file whose header asks for a billion points is only what is in it", async () => {
    const dir = folder(), t0 = Date.now();
    const raw = "Title: x\\nPlotname: Transient Analysis\\nFlags: real\\nNo. Variables: 900000000\\nNo. Points: 900000000\\nVariables:\\n\\t0\\ttime\\ttime\\nValues:\\n0\\t1\\n";
    await runDeckIn(`t\nV1 a 0 1\n.control\nshell printf '${raw}' > out.raw\n.endc\n.end\n`, dir);
    expect(Date.now() - t0).toBeLessThan(10_000);
  });
  it("models that include each other too deep say that it is the number of open files", async () => {
    const dir = folder();
    for (let i = 0; i < 90; i++) writeFileSync(join(dir, `m${i}.lib`), i < 89 ? `.include m${i + 1}.lib\n` : ".model DX D(IS=1e-14)\n");
    const r = await runDeckIn("t\n.include m0.lib\nV1 a 0 1\nD1 a 0 DX\n.control\nset filetype=ascii\nop\nwrite out.raw\n.endc\n.end\n", dir);
    expect(r.plots).toEqual([]);
    expect(r.log).toMatch(/may have 64 files open at once.*about 50 deep can't be read/);
  });
  it("Qixi's own small runs are in it too", async () => {
    expect(ng.sandbox).toBe(true);
    expect((await runNgspice("t\nV1 a 0 3\nR1 a 0 1k\n.end\n", [["op"]])).plots[0]!.vectors.find((v) => v.name.includes("a"))!.real[0]).toBeCloseTo(3);
  });
});

describe.skipIf(!box.works)("OpenVAF on a server", () => {
  const model = '`include "disciplines.vams"\nmodule r1(p,n);\ninout p,n; electrical p,n;\nanalog I(p,n) <+ V(p,n)/1000;\nendmodule\n';
  let was: string | undefined, own: string | undefined;
  beforeAll(() => ((was = process.env.QIXI_SERVER), (own = process.env.ZHINU_OPENVAF), void (process.env.QIXI_SERVER = "1")));
  afterAll(async () => {
    if (was === undefined) delete process.env.QIXI_SERVER;
    if (own === undefined) delete process.env.ZHINU_OPENVAF;
    else process.env.ZHINU_OPENVAF = own;
    await findOpenvaf(true);
    await boxState(true);
  });
  it("sees no settings and nothing of the server's environment, and has its limits", async () => {
    const fake = join(folder(), "openvaf");
    writeFileSync(fake, `#!/bin/sh\n[ "$1" = --version ] && echo "OpenVAF 1.0.0" && exit\n(env; cat '${process.env.ZHINU_CONFIG_DIR}/keys.json'; echo; ulimit -n; ls) > "$3" 2>&1\n`, { mode: 0o755 });
    process.env.ZHINU_OPENVAF = fake;
    await findOpenvaf(true);
    const said = readFileSync(await compileVerilogA(model, { slug: "seen" }), "utf8");
    expect(said).toContain("model.va");
    expect(said).not.toContain(SECRET);
    expect(said).not.toMatch(/QIXI_|ZHINU_/);
    expect(said).toMatch(/^64$/m);
    writeFileSync(fake, `#!/bin/sh\n[ "$1" = --version ] && echo "OpenVAF 1.0.1" && exit\nln -s '${process.env.ZHINU_CONFIG_DIR}/keys.json' "$3"\n`, { mode: 0o755 });
    await findOpenvaf(true);
    await expect(compileVerilogA(model, { slug: "link" })).rejects.toThrow(/wrote no .osdi file/);
  });
  it("the real one compiles, and says what is wrong", async ({ skip }) => {
    if (own === undefined) delete process.env.ZHINU_OPENVAF;
    else process.env.ZHINU_OPENVAF = own;
    if (!(await findOpenvaf(true)).available) skip();
    expect(existsSync(await compileVerilogA(model, { slug: "real" }))).toBe(true);
    await expect(compileVerilogA(model.replace("/1000", "/q"), { slug: "real" })).rejects.toThrow(/line 4.*'q'/);
  });
});

describe("without a working sandbox", () => {
  let was: string | undefined;
  beforeAll(() => void (was = process.env.QIXI_SERVER));
  afterEach(async () => {
    delete process.env.ZHINU_PYTHON_CONTAIN;
    if (was === undefined) delete process.env.QIXI_SERVER;
    await boxState(true);
    await findNgspice(true);
  });
  it("a server simulates nothing, and says why", async () => {
    process.env.ZHINU_PYTHON_CONTAIN = "none";
    process.env.QIXI_SERVER = "1";
    const s = await boxState(true);
    expect(s).toMatchObject({ works: false, needed: true });
    const dir = folder();
    await expect(startNgspice({ argv: ["/bin/sh", "-c", "echo x > ran"], own: [], timeoutMs: 5000, dir, models: [], job: {}, inBox: false })).rejects.toThrow(/Simulations are off on this server/);
    expect(existsSync(join(dir, "ran"))).toBe(false);
    const info = await findNgspice(true);
    expect(info).toMatchObject({ available: false });
    expect(info.install).toBe(NO_BOX(s.why));
    await expect(runNgspice("t\nR1 a 0 1\n.end", [["op"]])).rejects.toThrow(/Simulations are off on this server/);
  });
  it("a server compiles no Verilog and no Verilog-A of an editor's either", async () => {
    process.env.ZHINU_PYTHON_CONTAIN = "none";
    process.env.QIXI_SERVER = "1";
    await boxState(true);
    const made = join(folder(), "ran"), fake = join(folder(), "openvaf");
    writeFileSync(fake, `#!/bin/sh\n[ "$1" = --version ] && echo "OpenVAF 1.0.0" && exit\necho x > '${made}'\n`, { mode: 0o755 });
    const own = process.env.ZHINU_OPENVAF;
    process.env.ZHINU_OPENVAF = fake;
    try {
      expect(await findOpenvaf(true)).toMatchObject({ available: true, path: fake });
      await expect(compileVerilogA("module a(p); inout p; electrical p; endmodule\n")).rejects.toThrow(/Simulations are off on this server/);
      expect(existsSync(made)).toBe(false);
    } finally {
      if (own === undefined) delete process.env.ZHINU_OPENVAF;
      else process.env.ZHINU_OPENVAF = own;
      await findOpenvaf(true);
    }
    const tool = { tool: { available: true }, iverilog: "/bin/true", root: "/usr" } as unknown as Parameters<typeof compileVerilog>[0];
    expect(await compileVerilog(tool, [], new Map())).toMatchObject({ problems: [{ text: expect.stringMatching(/Simulations are off on this server/) }] });
  });
  it("a person's own computer runs as before", async () => {
    process.env.ZHINU_PYTHON_CONTAIN = "none";
    expect(await boxState(true)).toMatchObject({ works: false, needed: false });
    const dir = folder();
    await startNgspice({ argv: [process.execPath, "-e", "require('fs').writeFileSync('ran','x')"], own: [], timeoutMs: 10_000, dir, models: [], job: {} });
    expect(readFileSync(join(dir, "ran"), "utf8")).toBe("x");
  });
});

it.skipIf(!box.works)("asks for no host name of its own: the server's service (ProtectHostname) refuses that, and nothing would be simulated", () => {
  expect(readFileSync(join(import.meta.dirname, "../../../../scripts/server-setup.sh"), "utf8")).toContain("ProtectHostname=yes");
  expect(boxCommand(["/bin/true"], [], folder())[1]).not.toContain("--hostname");
});

// Seen on Ubuntu 24.04: inside Qixi's service the kernel refused a new /proc, since the one there has parts covered.
describe.skipIf(!box.works)("where the kernel refuses a sandbox its own /proc", () => {
  const covered = (cmd: string, args: string[]) => spawnSync(BWRAP!, ["--dev-bind", "/", "/", "--tmpfs", "/proc/bus", cmd, ...args], { encoding: "utf8", timeout: 20_000 });
  const refused = /Can't mount proc/.test(covered(BWRAP!, ["--ro-bind", "/", "/", "--unshare-all", "--proc", "/proc", "/bin/true"]).stderr);
  it("none of the sandboxes asks for one", () => {
    expect(boxCommand(["/bin/true"], [], scratch())[1]).not.toContain("--proc");
    expect(containedCommand(["/bin/true"], [], "bubblewrap").args).not.toContain("--proc");
    for (const f of ["../fence.ts", "box.ts", "verilog.ts", "../python/native.ts", "../code/tool-run.ts"]) expect(readFileSync(join(import.meta.dirname, f), "utf8"), f).not.toMatch(/["']--proc["']/);
  });
  it.skipIf(!refused)("a simulation, with firmware too, and an editor's Python still start there", () => {
    const [cmd, args] = boxCommand(["/bin/sh", "-c", "(sleep 0.2; echo late) & echo started"], [], scratch());
    const sim = covered(cmd, args);
    expect(`${sim.stdout}${sim.stderr}`).toBe("started\nlate\n");
    const py = containedCommand(["/usr/bin/python3", "-I", "-c", "print('python')"], [], "bubblewrap");
    const r = covered(py.cmd, py.args);
    expect(`${r.stdout}${r.stderr}`).toBe("python\n");
  });
});

describe("the filter for system calls", () => {
  const headers = { x64: ["/usr/include/x86_64-linux-gnu/asm/unistd_64.h", "/usr/include/asm/unistd_64.h"], arm64: ["/usr/include/asm-generic/unistd.h"] };
  for (const [i, cpu] of (["x64", "arm64"] as const).entries()) {
    const file = headers[cpu].find((f) => existsSync(f));
    it.skipIf(!file)(`its numbers are the kernel's (${cpu})`, () => {
      const text = readFileSync(file!, "utf8");
      const wrong = Object.entries(REFUSED).filter(([name, n]) => {
        const m = new RegExp(`#define __NR(?:3264)?_${name}\\s+(\\d+)`).exec(text);
        return m && Number(m[1]) !== n[i];
      });
      expect(wrong).toEqual([]);
      expect(Object.keys(REFUSED).filter((n) => new RegExp(`#define __NR(?:3264)?_${n}\\s`).test(text)).length).toBeGreaterThan(30);
    });
  }
  it("another processor gets none", () => expect(syscallFilter("riscv64")).toBeUndefined());
});
