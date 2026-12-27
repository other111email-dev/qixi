/**
 * The simulation sandbox (Q0095), attacked: what a deck's own script, or a program in ngspice's place, may try. Each of
 * these worked before the sandbox. `sh` stands in for ngspice in most: a script that has a shell can do anything it can.
 */
import { existsSync, lstatSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { arch, homedir, release, tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeAll, describe, expect, it } from "vitest";
import { boxCommand, boxState, LIMITS, mayNotRead, NO_BOX, scratchFolders, startNgspice } from "./box.ts";
import { REFUSED, syscallFilter } from "./box-filter.ts";
import { findNgspice, runDeckIn, runNgspice } from "./ngspice.ts";

process.env.ZHINU_CONFIG_DIR = mkdtempSync(join(tmpdir(), "zhinu-cfg-"));
process.env.ZHINU_CACHE_DIR = mkdtempSync(join(tmpdir(), "zhinu-cache-"));
const SECRET = "hunter2-in-the-settings";
writeFileSync(join(process.env.ZHINU_CONFIG_DIR, "keys.json"), SECRET);
process.env.QIXI_TEST_KEY = SECRET;

const box = await boxState(true);
const ng = await findNgspice(true);
const folder = () => mkdtempSync(join(tmpdir(), "zhinu-run-"));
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
    const withProc = await sh(`grep -l . /proc/[0-9]*/comm | wc -l; cat /proc/[0-9]*/environ | tr '\\0' '\\n'; true`, { helpers: true });
    expect(Number(withProc.stdout.trim().split("\n")[0])).toBeLessThan(10);
    expect(withProc.out).not.toContain(SECRET);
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
  it("Qixi's own small runs are in it too", async () => {
    expect(ng.sandbox).toBe(true);
    expect((await runNgspice("t\nV1 a 0 3\nR1 a 0 1k\n.end\n", [["op"]])).plots[0]!.vectors.find((v) => v.name.includes("a"))!.real[0]).toBeCloseTo(3);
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
