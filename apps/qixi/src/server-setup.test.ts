/**
 * scripts/server-setup.sh (Q0059) rehearsed in a throwaway folder (--rehearse): nothing outside it is written, nothing
 * of the system is run. The "source" is a stand-in whose build is a stand-in `pnpm`; its data files are Qixi's own.
 */
import { FOR_NEWER } from "../../../packages/server/src/safety/kept.ts";
import { FRONT_FILES } from "./front/own-settings.ts";
import { spawn, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { chmodSync, copyFileSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, readlinkSync, statSync, symlinkSync, unlinkSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import { beforeAll, describe, expect, it } from "vitest";
import { writeZip, type ZipEntry } from "../../../packages/server/src/zip.ts";
import { LEAVE_DAYS } from "@zhinu/core";
import { REPO } from "./qixi-server.ts";

const SCRIPT = join(REPO, "scripts/server-setup.sh");
const tmp = mkdtempSync(join(tmpdir(), "qixi-setup-"));
const root = join(tmp, "root"), source = join(tmp, "source"), bin = join(tmp, "bin");
const at = (...p: string[]) => join(root, ...p);
const file = (path: string, text: string, mode?: number) => {
  mkdirSync(join(path, ".."), { recursive: true });
  writeFileSync(path, text, mode ? { mode } : {});
};
/** Started as from a root whose own umask is 077, with a setting that would send pnpm outside the folder. */
const started = (...args: string[]) => ["-c", 'umask 077; exec bash "$@"', "_", SCRIPT, "--rehearse", root, ...args];
const environment = () => ({ ...process.env, SUDO_USER: "mei", XDG_DATA_HOME: join(tmp, "outside"), PATH: `${bin}${delimiter}${process.env.PATH}` });
const run = (...args: string[]) => {
  const r = spawnSync("bash", started(...args), { encoding: "utf8", env: environment() });
  return { code: r.status, out: r.stdout + r.stderr };
};
const commands = () => {
  const c = existsSync(at("commands.log")) ? readFileSync(at("commands.log"), "utf8").split("\n").filter(Boolean) : [];
  writeFileSync(at("commands.log"), "");
  return c;
};
/** Each build first ends what the build user still runs, and again before root takes the result. */
const ENDS = "pkill -KILL -u qixi-build";
const STOP = "systemctl stop qixi.service", START = ["systemctl reset-failed qixi.service", "systemctl start qixi.service"];
const version = (name: "current" | "previous") => (existsSync(at("opt/qixi", name)) ? readlinkSync(at("opt/qixi", name)).split("/").pop() : undefined);
const kbFile = at("var/lib/qixi/kb/_kb/kb.json"), note = at("var/lib/qixi/kb/note.md");
const kb = (n: number) => file(kbFile, `{\n  "kbSchemaVersion": ${n}\n}\n`);
const files = () => (existsSync(at("var/backups/qixi")) ? readdirSync(at("var/backups/qixi")).sort() : []);
const backups = () => files().filter((f) => f.endsWith(".tar.gz"));
/** Versions are named by the second. */
const sum = (t: string) => createHash("sha256").update(t).digest("hex");
const second = () => new Promise((r) => setTimeout(r, 1100));

describe.skipIf(process.platform !== "linux")("the server's setup script, rehearsed", { timeout: 60_000 }, () => {
  beforeAll(() => {
    file(join(source, "apps/qixi/src/main.ts"), "");
    file(join(source, "apps/qixi/src/build-node.ts"), "");
    file(join(source, "scripts/server-setup.sh"), readFileSync(SCRIPT, "utf8"));
    file(join(source, "packages/cli/src/main.ts"), "console.log(JSON.stringify({ args: process.argv.slice(2), config: process.env.ZHINU_CONFIG_DIR, several: process.env.QIXI_SEVERAL_KBS || undefined }));");
    file(join(source, "node_modules/left/out.js"), "");
    file(join(bin, "pnpm"), '#!/bin/sh\necho "$PWD: $* ${XDG_DATA_HOME-}" >>"$HOME/../../../../pnpm.log"\n[ ! -e fail-build ]\n');
    chmodSync(join(bin, "pnpm"), 0o755);
    mkdirSync(root, { recursive: true });
  });

  it("refuses an address or a time that isn't one, and commands before it is installed", () => {
    for (const url of ["", "http://q.example", "https://q.example/x", "https://q.example\nX=1", "https://$(id)"]) expect(run("install", "--url", url, "--from", source).code, url).toBe(1);
    expect(run("install", "--url", "https://q.example", "--backup-at", "25:00", "--from", source).out).toMatch(/a time like/);
    for (const port of ["80", "1023", "65536"]) expect(run("install", "--url", "https://q.example", "--port", port, "--from", source).out, port).toMatch(/from 1024 to 65535/);
    expect(run("update", "--from", source).out).toMatch(/isn't installed/);
    expect(existsSync(at("opt/qixi/current"))).toBe(false);
  });

  it("isn't rehearsed as root, whose build would run packages' code", () => {
    file(join(bin, "id"), "#!/bin/sh\necho 0\n", 0o755);
    const r = run("install", "--url", "https://q.example", "--from", source);
    spawnSync("rm", [join(bin, "id")]);
    expect(r.out).toMatch(/without sudo/);
    expect(r.code).toBe(1);
    expect(readdirSync(root)).toEqual([]);
  });

  it("installs: a built version, settings, units that systemd accepts, start on boot and a nightly backup", () => {
    const r = run("install", "--url", "https://q.example/", "--from", source, "--port", "6032");
    expect(r.out).toContain("sudo qixi-server invite <your name> --as owner");
    // A rehearsal says that nothing was started.
    expect(r.out).toMatch(/rehearsed: .*nothing was started/);
    expect(r.out).not.toContain("Qixi runs on");
    expect(r.code).toBe(0);
    const v = at("opt/qixi/current/");
    expect(existsSync(join(v, "node_modules/left"))).toBe(false);
    expect(statSync(join(v, "apps/qixi/src/main.ts")).mode & 0o022).toBe(0);
    expect(readFileSync(at("pnpm.log"), "utf8")).toMatch(/install --frozen-lockfile --package-import-method=copy \n.*build:pages \n$/);
    // Qixi's user gets to its program whatever root's umask is.
    for (const d of ["opt/qixi", "opt/qixi/releases", "etc/qixi", "var/lib/qixi"]) expect(statSync(at(d)).mode & 0o777, d).toBe(0o755);
    expect(readlinkSync(at("usr/local/sbin/qixi-server"))).toBe("/opt/qixi/current/qixi-server");
    const env = readFileSync(at("etc/qixi/server.env"), "utf8");
    expect(env).toMatch(/^QIXI_SERVER=1$/m);
    expect(env).toMatch(/^QIXI_PUBLIC_URL=https:\/\/q\.example$/m);
    expect(env).toMatch(/^QIXI_PORT=6032$/m);
    for (const d of ["kb", "config"]) expect(statSync(at("var/lib/qixi", d)).mode & 0o777).toBe(0o700);
    const did = commands();
    expect(did.filter((c) => c.startsWith("useradd --system"))).toHaveLength(2);
    expect(did).toContain("systemctl enable qixi.service qixi-backup.timer");
    expect(did.at(-1)).toBe("systemctl start qixi.service");
    const unit = readFileSync(at("etc/systemd/system/qixi.service"), "utf8");
    for (const line of ["User=qixi", "ProtectSystem=strict", "NoNewPrivileges=yes", "WantedBy=multi-user.target"]) expect(unit.split("\n")).toContain(line);
    expect(unit.match(/^ReadWritePaths=.*$/m)![0]).not.toContain("/opt");
    expect(readFileSync(at("etc/systemd/system/qixi-backup.timer"), "utf8")).toContain("OnCalendar=*-*-* 03:30:00");
    expect(run("install", "--url", "https://q.example", "--from", source).out).toMatch(/installed already/);
    const st = run("status");
    expect(st.out).toMatch(/newest backup: none yet/);
    expect(st.code).toBe(0);
  });

  it("status says whether simulations run in their sandbox, as Qixi found it when it started (Q0095)", () => {
    const f = at("var/cache/qixi/simulations/sandbox.txt");
    file(f, "SIMULATIONS ARE OFF, their sandbox doesn't work: no \x1b[31muser namespaces (tried 2026-12-26T20:00:00Z)\nmore\n");
    const out = run("status").out;
    expect(out).toContain("qixi-server: SIMULATIONS ARE OFF, their sandbox doesn't work: no [31muser namespaces");
    expect(out).not.toMatch(/\x1b|^more$/m);
    file(f, "simulations run in a sandbox (bubblewrap) (tried 2026-12-26T20:00:00Z)\n");
    expect(run("status").out).toContain("simulations run in a sandbox (bubblewrap)");
    // Bubblewrap is there and Qixi has said nothing yet: not known, and not "nothing is missing".
    file(join(bin, "bwrap"), "#!/bin/sh\nexit 0\n", 0o755);
    unlinkSync(f);
    const none = run("status").out;
    unlinkSync(join(bin, "bwrap"));
    file(f, "simulations run in a sandbox (bubblewrap) (tried 2026-12-26T20:00:00Z)\n");
    expect(none).toMatch(/not known[^]*  - whether simulations run in their sandbox[^\n]*\n.* sudo systemctl restart qixi/);
    expect(none).not.toContain("nothing is missing");
  });

  it("status: an ngspice that gives no answer is not known; none at all names the line that works", () => {
    file(join(bin, "ngspice"), "#!/bin/sh\nexit 1\n", 0o755);
    const mute = run("status").out;
    // Ubuntu 22.04's has no code model that runs a program.
    file(join(bin, "ngspice"), "#!/bin/sh\necho ngspice-36\n", 0o755);
    file(at("usr/lib/x/ngspice/digital.cm"), "d_inverter\0");
    const old = run("status").out;
    file(at("usr/lib/x/ngspice/digital.cm"), "d_inverter\0d_process\0");
    const newer = run("status").out;
    spawnSync("rm", ["-r", at("usr/lib/x")]);
    unlinkSync(join(bin, "ngspice"));
    expect(old).toMatch(/this system's ngspice-36[^]*  - Qixi's own ngspice: with this system's no simulation runs that has an Arduino's program in it\n/);
    expect(newer).toMatch(/  - Qixi's own ngspice\n/);
    expect(mute).toMatch(/ngspice, but it gives no answer[^]*not known[^]*  - whether this system's ngspice works\n.* ngspice --version/);
    if (spawnSync("sh", ["-c", "command -v ngspice"]).status === 0) return; // this computer has one
    expect(run("status").out).toMatch(/  - ngspice, so nothing can be simulated\n.* sudo apt-get install ngspice && sudo systemctl restart qixi\n/);
  });

  it("status says whether KiCad's libraries and the Arduino tools are there, as Qixi itself finds them", () => {
    expect(run("status").out).not.toMatch(/KiCad|Arduino/); // a version without that code
    // Qixi's own two files; what they import from a package comes from this checkout.
    const v = at("opt/qixi/current/packages/server/src");
    for (const f of ["kicad-libraries.ts", "code/build.ts"]) file(join(v, f), `export * from ${JSON.stringify(join(REPO, "packages/server/src", f))};\n`);
    const env = at("etc/qixi/server.env"), before = readFileSync(env, "utf8"), libs = join(tmp, "kicad"), arduino = join(tmp, "arduino");
    writeFileSync(env, `${before}QIXI_KICAD_LIBRARIES=none\nKICAD9_SYMBOL_DIR=${join(libs, "symbols")}\nKICAD9_FOOTPRINT_DIR=${join(libs, "footprints")}\nARDUINO_PACKAGES=${arduino}\n`);
    const none = run("status").out;
    for (const w of ["KiCad symbols: none", "KiCad footprints: none"]) expect(none).toContain(`${w} (docs/server.md, KiCad symbols and footprints)`);
    expect(none).toContain("Arduino tools: none (docs/server.md, The Arduino tools)");
    const guide = join(REPO, "docs/server.md"); // not in the public copy
    if (existsSync(guide)) for (const h of ["The Arduino tools", "KiCad symbols and footprints"]) expect(readFileSync(guide, "utf8")).toContain(`### ${h}\n`);
    // In one place, what is missing, each with the line that adds it.
    expect(none).toMatch(/missing \(\d+\), each with the line that adds it:[^]*  - the Arduino tools, so no sketch can be built/);
    expect(none).toContain(`  - KiCad symbols\nqixi-server:       sudo ${source}/scripts/server-setup.sh update --from ${source}\n`);
    expect(none).toMatch(/  - Niulang's native engine\n.* no build for linux-\w+ is published for this version\. With a file: .* --engine <file>\n/);
    file(join(libs, "symbols/Device.kicad_sym"), "");
    file(join(arduino, "hardware/avr/1.8.6/cores/arduino/Arduino.h"), "");
    file(join(arduino, "tools/avr-gcc/7.3.0-x/bin/avr-gcc"), "");
    const some = run("status").out;
    expect(some).toContain(`KiCad symbols: ${join(libs, "symbols")}`);
    expect(some).toContain("KiCad footprints: none");
    expect(some).toContain("Arduino tools: Arduino AVR core 1.8.6, avr-gcc 7.3.0");
    expect(some).not.toMatch(/  - (the Arduino tools|KiCad symbols)/);
    // The settings name a folder of somebody's own: `qixi-server arduino` alone would fetch nothing.
    expect(none).toMatch(/names a folder of your own, where they aren't[^\n]*\n[^\n]* sudo sed -i -E '\/\^ARDUINO_[^\n]* && sudo qixi-server arduino\n/);
    // Qixi's code can't be asked: that is not "nothing is missing".
    file(join(v, "code/build.ts"), "throw new Error('not today');\n");
    const deaf = run("status").out;
    expect(deaf).toMatch(/not known \(\d+\), each with the line that says more:[^]*  - whether KiCad's libraries and the Arduino tools are there\n.* sudo cat .*status\.log\n/);
    expect(deaf).not.toContain("nothing is missing");
    expect(readFileSync(at("opt/qixi/status.log"), "utf8")).toContain("not today");
    writeFileSync(env, before);
    spawnSync("rm", ["-r", at("opt/qixi/current/packages/server")]);
  });

  it("the settings it writes are ones the server starts with", async () => {
    const { serverMode } = await import("@zhinu/server/server-mode");
    const env = Object.fromEntries(readFileSync(at("etc/qixi/server.env"), "utf8").split("\n").filter((l) => /^[A-Z]/.test(l)).map((l) => l.split(/=(.*)/).slice(0, 2)));
    for (const k of ["ZHINU_KB", "ZHINU_CONFIG_DIR"]) env[k] = at(env[k]);
    expect(serverMode(env, { program: at("opt/qixi/current"), uid: 1000 })).toMatchObject({ origin: "https://q.example" });
    // The limits it shows as Qixi's own are.
    const shown = readFileSync(at("etc/qixi/server.env"), "utf8").replace(/^#(QIXI_LIMIT_\w+=\d+)$/gm, "$1").match(/^QIXI_LIMIT_\w+=\d+$/gm)!;
    expect(shown.map((l) => l.split("=")[0])).toEqual(["QIXI_LIMIT_SIMULATIONS", "QIXI_LIMIT_LIVE_RUNS", "QIXI_LIMIT_UPLOAD_MB", "QIXI_LIMIT_CONNECTIONS"]);
    expect(serverMode({ ...env, ...Object.fromEntries(shown.map((l) => l.split("="))) }, { uid: 1000 })!.limits).toEqual(serverMode(env, { uid: 1000 })!.limits);
  });

  it("a link for a person is made by Qixi's own user, for the public address", () => {
    const r = run("invite", "Ben K", "--as", "owner");
    expect(JSON.parse(r.out)).toEqual({ args: ["people", "invite", "Ben K", "--as", "owner", "--url", "https://q.example", "--actor", "mei"], config: at("var/lib/qixi/config") });
    // With several knowledge bases it is told: who left something behind is looked at in each write of the list (Q0117).
    const set = at("etc/qixi/server.env"), was = readFileSync(set, "utf8");
    writeFileSync(set, `${was}QIXI_SEVERAL_KBS=1\n`);
    const several = JSON.parse(run("invite", "Ben K").out) as { several?: string };
    writeFileSync(set, was);
    expect(several.several).toBe("1");
  });

  it("backs up with Qixi stopped, starts it again also when that fails, and keeps eight nights", () => {
    kb(21);
    file(note, "first");
    file(at("var/lib/qixi/config/access.json"), '{"schemaVersion": 1}');
    file(at("var/lib/qixi/config/server.json"), "token");
    file(at("var/lib/qixi/kb/projects/robot/config/server.json"), "a project's own");
    commands();
    for (let i = 1; i <= 9; i++) file(at(`var/backups/qixi/nightly-2026010${i}-033000.tar.gz`), "old");
    expect(run("backup", "--nightly").code).toBe(0);
    expect(commands()).toEqual([STOP, ...START]);
    const left = backups();
    expect(left).toHaveLength(8);
    expect(left).not.toContain("nightly-20260102-033000.tar.gz");
    const made = at("var/backups/qixi", left.at(-1)!);
    // Qixi's group may read it (Q0065); nobody else.
    expect(statSync(made).mode & 0o777).toBe(0o640);
    const list = spawnSync("tar", ["-tzf", made], { encoding: "utf8" }).stdout;
    expect(list).toContain("kb/note.md");
    expect(list).toContain("config/access.json");
    expect(list).toContain("kb/projects/robot/config/server.json");
    expect(list).not.toMatch(/^config\/server\.json$/m);
    // A folder in the way of the archive.
    file(join(bin, "gzip"), "#!/bin/sh\nexit 1\n", 0o755);
    expect(run("backup").code).toBe(1);
    file(join(bin, "gzip"), '#!/bin/sh\nPATH=${PATH#*:}\nexec gzip "$@"\n', 0o755);
    expect(commands().at(-1)).toBe("systemctl start qixi.service");
    expect(backups()).toEqual(left);
  });

  it("checks what it made, says so in a file Qixi reads, and tells when the last good one is old (Q0065)", () => {
    const dir = at("var/backups/qixi"), last = () => JSON.parse(readFileSync(join(dir, "last.json"), "utf8"));
    expect(last()).toMatchObject({ kind: "qixi", ok: false, why: "writing it failed" });
    expect(run("status").out).toMatch(/last good backup: nightly-[^]*THE LAST TRY FAILED: \S+Z, writing it failed/);
    expect(run("backup").code).toBe(0);
    expect(last()).toMatchObject({ schemaVersion: 1, kind: "qixi", ok: true, why: "" });
    expect(Math.abs(Date.parse(last().at) - Date.now())).toBeLessThan(60_000);
    const made = backups().filter((f) => f.startsWith("qixi-")).at(-1)!, sum = spawnSync("sha256sum", [made], { cwd: dir, encoding: "utf8" }).stdout;
    expect(readFileSync(join(dir, `${made}.sha256`), "utf8")).toBe(sum);
    for (const f of [made, `${made}.sha256`, "last.json"]) expect(statSync(join(dir, f)).mode & 0o777, f).toBe(0o640);
    expect(statSync(dir).mode & 0o777).toBe(0o750);
    expect(run("status").out).not.toMatch(/LAST TRY FAILED|DAYS OLD/);
    // A tar that loses a byte of a file on the way: compared with the data, it isn't kept.
    file(join(bin, "tar"), `#!/bin/sh\nPATH=\${PATH#*:}\ncase "$*" in *-czf*) echo other >"${note}"; tar "$@"; r=$?; echo first >"${note}"; exit $r ;; esac\nexec tar "$@"\n`, 0o755);
    const had = readFileSync(note, "utf8"), bad = run("backup");
    spawnSync("rm", [join(bin, "tar")]);
    file(note, had);
    expect(bad.out).toMatch(/isn't the same as the data/);
    expect(bad.code).toBe(1);
    expect(files().filter((f) => f.endsWith(".part"))).toEqual([]);
    // Every good one three days old; one that has changed since doesn't count any more, nor can it be restored.
    const good = files().filter((f) => f.endsWith(".sha256")).map((f) => f.slice(0, -7));
    for (const f of good) spawnSync("touch", ["-d", "3 days ago", join(dir, f)]);
    expect(run("status").out).toMatch(/MORE THAN 2 DAYS OLD/);
    const bytes = readFileSync(join(dir, made));
    bytes[bytes.length >> 1]! ^= 1;
    writeFileSync(join(dir, made), bytes);
    expect(run("restore", join(dir, made)).out).toMatch(/damaged/);
    expect(run("backup", "--nightly").out).toMatch(/damaged: .*qixi-/);
    expect(files()).toContain(`${made}.damaged`);
    expect(files()).not.toContain(`${made}.sha256`);
    expect(run("status").out).not.toMatch(/DAYS OLD/);
  });

  /** A program of the system that does something else first, for as long as `during` runs. */
  const instead = async (name: string, script: string, during: () => void | Promise<void>) => {
    file(join(bin, name), `#!/bin/bash\nPATH=\${PATH#*:}\n${script}\nexec ${name} "$@"\n`, 0o755);
    try { await during(); } finally { unlinkSync(join(bin, name)); }
  };
  const dir = at("var/backups/qixi"), newest = () => backups().filter((f) => f.startsWith("qixi-")).at(-1)!;

  it("a good backup whose checksum file is broken stays, and gets a new one (review 14, 3)", async () => {
    await second();
    expect(run("backup").code).toBe(0);
    const made = newest(), sum = readFileSync(join(dir, `${made}.sha256`), "utf8");
    for (const broken of ["", sum.slice(0, 20), "\0".repeat(90)]) {
      writeFileSync(join(dir, `${made}.sha256`), broken);
      expect(run("status").out).not.toContain(`last good backup: ${made}`);
      await second();
      expect(run("backup", "--nightly").out).not.toMatch(/damaged/);
      expect(readFileSync(join(dir, `${made}.sha256`), "utf8")).toBe(sum);
    }
    // The checksum can't be written: said as that, and nothing half made stays.
    await second();
    const was = files();
    await instead("sync", 'case "$*" in *sha256.part*) exit 1 ;; esac', () => {
      const r = run("backup");
      expect(r.out).toMatch(/checksum couldn't be written/);
      expect(r.out).not.toMatch(/damaged/);
    });
    expect(files()).toEqual(was);
  });

  it("nothing of an interrupted backup stays: removed at once, at the machine's next start, or by the next one (review 14, 4)", async () => {
    await second();
    const flag = join(tmp, "copying");
    await instead("tar", `case "$*" in *-czf*) tar "$@"; touch "${flag}"; sleep 1; exit 0 ;; esac`, async () => {
      commands();
      const p = spawn("bash", started("backup"), { env: environment(), stdio: "ignore" }), over = new Promise((r) => p.once("exit", r));
      while (!existsSync(flag)) await new Promise((r) => setTimeout(r, 20));
      expect(files().some((f) => f.endsWith(".part"))).toBe(true);
      p.kill("SIGTERM");
      await over;
    });
    expect(files().filter((f) => f.endsWith(".part"))).toEqual([]);
    expect(commands()).toEqual([STOP, ...START]);
    // The power went: nothing could tidy up.
    const parts = ["qixi-20260101-000000.tar.gz.part", "nightly-20260101-000000.tar.gz.sha256.part"], leave = () => { for (const f of parts) file(join(dir, f), "keys"); };
    leave();
    expect(run("status").out).toMatch(/UNFINISHED: qixi-20260101-000000\.tar\.gz\.part/);
    expect(run("tidy").code).toBe(0);
    expect(files().filter((f) => f.endsWith(".part"))).toEqual([]);
    expect(run("status").out).not.toMatch(/UNFINISHED/);
    expect(readFileSync(at("etc/systemd/system/qixi-backup-tidy.service"), "utf8")).toContain("ExecStart=/usr/local/sbin/qixi-server tidy");
    leave();
    expect(run("backup").code).toBe(0);
    expect(files().filter((f) => f.endsWith(".part"))).toEqual([]);
  });

  it("a backup has its name only once it is checked (review 14, 7)", async () => {
    await second();
    const seen = join(tmp, "seen"), had = backups();
    await instead("sha256sum", `ls "${dir}" | tr '\\n' ' ' >>"${seen}"; echo >>"${seen}"`, () => void expect(run("backup").code).toBe(0));
    const made = newest(), then = readFileSync(seen, "utf8").split("\n").filter(Boolean).map((l) => l.trim().split(" "));
    expect(had).not.toContain(made);
    expect(then[0]).toContain(`${made}.part`);
    for (const l of then) if (l.includes(made)) expect(l).toContain(`${made}.sha256`);
  });

  it("what Settings needs is mended when it is half there, and doesn't stop a backup (review 14, 9)", async () => {
    const unit = at("etc/systemd/system/qixi-backup-asked.path"), right = readFileSync(unit, "utf8");
    file(unit, "[Unit]\nDescription=an older one\n");
    await second();
    expect(run("backup", "--nightly").code).toBe(0);
    expect(readFileSync(unit, "utf8")).toBe(right);
    unlinkSync(unit);
    mkdirSync(unit); // can't be written
    await second();
    const r = run("backup", "--nightly");
    expect(r.out).toMatch(/can't be set up/);
    expect(r.code).toBe(0);
    spawnSync("rmdir", [unit]);
    file(unit, right);
  });

  it("makes one when an owner asks in Settings, at most every five minutes, and never reads what Qixi wrote", async () => {
    const unit = (n: string) => readFileSync(at("etc/systemd/system", n), "utf8");
    expect(unit("qixi-backup-asked.path")).toContain("PathChanged=/var/lib/qixi/home/ask-backup");
    expect(unit("qixi-backup-asked.service")).toContain("ExecStart=/usr/local/sbin/qixi-server backup --asked");
    // A pipe nobody writes to would hold up whoever reads it.
    spawnSync("mkfifo", [at("var/lib/qixi/home/ask-backup")]);
    commands();
    expect(run("backup", "--asked").code).toBe(0);
    expect(commands()).toEqual([STOP, ...START]);
    const asked = () => backups().filter((f) => f.startsWith("asked-")).length;
    expect(asked()).toBe(1);
    const again = run("backup", "--asked");
    expect(again.out).toMatch(/a moment ago: not made again/);
    expect(again.code).toBe(0);
    expect(commands()).toEqual([]);
    expect(asked()).toBe(1);
    // The clock was wrong once: a mark in the future holds nobody up (review 14, 10).
    const later = new Date(Date.now() + 86_400_000);
    utimesSync(join(dir, ".asked"), later, later);
    await second();
    expect(run("backup", "--asked").out).toMatch(/backup made/);
    expect(asked()).toBe(2);
    spawnSync("rm", [at("var/lib/qixi/home/ask-backup")]);
  });

  it("a server set up by an earlier version gets what Settings needs from its next backup", () => {
    for (const n of ["path", "service"]) spawnSync("rm", [at(`etc/systemd/system/qixi-backup-asked.${n}`)]);
    commands();
    expect(run("backup", "--nightly").code).toBe(0);
    expect(commands()).toEqual(["systemctl daemon-reload", "systemctl enable --now qixi-backup-asked.path", "systemctl enable qixi-backup-tidy.service", STOP, ...START]);
    expect(existsSync(at("etc/systemd/system/qixi-backup-asked.path"))).toBe(true);
  });

  it("restores a backup and keeps what was there", () => {
    file(note, "second");
    const r = run("restore", at("var/backups/qixi", backups().at(-1)!));
    expect(r.out).toMatch(/is back/);
    expect(r.out).toMatch(/someone you removed since can sign in again.*people list/);
    expect(readFileSync(note, "utf8")).toBe("first");
    const aside = readdirSync(at("var/lib/qixi")).filter((d) => d.startsWith("replaced-"));
    expect(readFileSync(at("var/lib/qixi", aside[0]!, "kb/note.md"), "utf8")).toBe("second");
    file(at("bad.tar.gz"), "no");
    expect(run("restore", at("bad.tar.gz")).out).toMatch(/damaged/);
    expect(readFileSync(note, "utf8")).toBe("first");
  });

  /** Who asked for their account to be deleted (Q0400): one is just being taken away, the others wait. */
  const leaving = at("var/lib/qixi/config/leaving.json"), SOON = "2026-01-02T00:00:00.000Z";
  const waits = (id: string, more = {}) => ({ id, name: id, at: "2025-12-26T00:00:00.000Z", until: SOON, seen: SOON, done: [], ...more });
  const asked = () => file(leaving, JSON.stringify({ schemaVersion: 1, leaving: [waits("mei", { wait: "2026-01-03T00:00:00.000Z" }), waits("ann"), waits("gus", { gone: true, done: ["shared"] })] }), 0o600);
  const all7 = (from: number) => {
    const f = JSON.parse(readFileSync(leaving, "utf8")) as { schemaVersion: number; leaving: { id: string; until: string; seen: string }[] }, [mei, ann, gus] = f.leaving;
    expect([f.schemaVersion, f.leaving.length, gus]).toEqual([1, 3, waits("gus", { gone: true, done: ["shared"] })]);
    for (const [l, id] of [[mei!, "mei"], [ann!, "ann"]] as const) {
      expect(l).toEqual(waits(id, { until: l.until, seen: l.seen }));
      expect(Date.parse(l.until) - Date.parse(l.seen)).toBe(LEAVE_DAYS * 86_400_000);
      expect(Date.parse(l.seen)).toBeGreaterThanOrEqual(from);
    }
    expect(statSync(leaving).mode & 0o777).toBe(0o600);
  };

  it("a backup from somebody's days before their account is deleted gives them all of those again, before Qixi starts; designs alone change none (Q0400)", async () => {
    const pack = (name: string, ...what: string[]) => (expect(spawnSync("tar", ["-C", at("var/lib/qixi"), "-czf", join(tmp, name), ...what]).status).toBe(0), join(tmp, name));
    asked();
    const whole = pack("waits.tar.gz", "kb", "config"), designs = pack("waits-designs.tar.gz", "kb");
    file(leaving, '{"schemaVersion": 1, "leaving": []}'); // both kept theirs since
    const from = Date.now(), r = run("restore", whole);
    expect([r.code, r.out]).toEqual([0, expect.stringMatching(/2 account\(s\) waited to be deleted when that backup was made[^\n]*each has 7 days from now again/)]);
    all7(from);
    asked();
    await second();
    expect(run("restore", designs).out).not.toMatch(/waited to be deleted/);
    expect(readFileSync(leaving, "utf8")).toContain(SOON);
    // Where giving the days again fails, Qixi stays stopped: only after it does the way out start it.
    expect(readFileSync(SCRIPT, "utf8")).toMatch(/days_again; fi[^\n]*\n  trap 'drop_unfinished; start' EXIT\n/);
    // One that can't be read, and one that would never end: nobody's is deleted by it, and it is kept.
    file(leaving, "{");
    const broken = pack("broken.tar.gz", "kb", "config");
    unlinkSync(leaving);
    await second();
    expect(run("restore", broken)).toMatchObject({ code: 0, out: expect.stringMatching(/they have to ask again/) });
    expect(existsSync(leaving)).toBe(false);
    expect(readdirSync(at("var/lib/qixi")).filter((d) => existsSync(at("var/lib/qixi", d, "leaving.json-of-the-backup")))).toHaveLength(1);
  });

  it.skipIf(!["/usr/bin/rrsync", "/usr/bin/rsync"].every(existsSync))("another machine fetches the backups as docs/server.md says, and its key does nothing else (Q0065)", () => {
    // The guide's lines are also in the script that does them for real in arm.yml. The public copy has only the script.
    const real = readFileSync(join(REPO, "scripts/try-backup-fetch.sh"), "utf8"), guide = join(REPO, "docs/server.md");
    const fetching = /^ *(rsync -rt .*) -e "ssh [^"]*" qixi-fetch@localhost:\/ ~\/qixi-backups\/$/m.exec(real)![1]!;
    if (existsSync(guide)) {
      const docs = readFileSync(guide, "utf8"), lines = [...real.matchAll(/^# guide: .*\n([^]*?)^# guide end$/gm)].flatMap((m) => m[1]!.trim().split("\n"));
      expect(lines.length).toBeGreaterThan(4);
      for (const l of lines) expect(docs).toContain(`   ${l.replace('echo "$line"', `echo 'restrict,command="/usr/bin/rrsync -ro /var/backups/qixi" ssh-ed25519 AAAA…'`)}\n`);
      expect(docs).toContain(`${fetching} -e "ssh -i ~/.ssh/qixi-backups -o IdentitiesOnly=yes" qixi-fetch@<server>:/ ~/qixi-backups/`);
    }
    const dir = at("var/backups/qixi"), copy = join(tmp, "copy"), ssh = join(bin, "stand-in-ssh");
    // What sshd does with the line in authorized_keys: its command runs, and is told what the other side asked for.
    const only = /command=\\"(\/usr\/bin\/rrsync -ro) \/var\/backups\/qixi\\"/.exec(real)![1]!;
    file(ssh, `#!/bin/bash\nwhile [ "\${1#-}" != "$1" ]; do shift; done\nshift\nSSH_ORIGINAL_COMMAND="$*" exec ${only} "${dir}"\n`, 0o755);
    const sh = (command: string) => spawnSync("bash", ["-c", command], { encoding: "utf8" });
    mkdirSync(copy);
    expect(sh(`${fetching} -e "${ssh}" x:/ "${copy}/"`).status).toBe(0);
    expect(readdirSync(copy).sort()).toEqual(files().filter((f) => /\.tar\.gz(\.sha256)?$/.test(f)));
    expect(spawnSync("sh", ["-c", "sha256sum -c *.sha256"], { cwd: copy }).status).toBe(0);
    expect(sh(`rsync -e "${ssh}" "${note}" x:/`).stderr).toMatch(/read-only/);
    expect(existsSync(join(dir, "note.md"))).toBe(false);
    expect(sh(`rsync -e "${ssh}" x:/../../lib/qixi/config/access.json "${copy}/"`).status).not.toBe(0);
    expect(existsSync(join(copy, "access.json"))).toBe(false);
    expect(spawnSync(ssh, ["x", "id"], { encoding: "utf8" }).stdout).toBe("");
  });

  it("a designs-only file changes the designs alone, and a newer Qixi's backup is refused (Q0065)", () => {
    const made = join(tmp, "designs"), archive = join(tmp, "designs.tar.gz"), access = at("var/lib/qixi/config/access.json"), was = readFileSync(access, "utf8"), before = readFileSync(kbFile, "utf8");
    const pack = (n: number) => {
      file(join(made, "kb/note.md"), "from the file");
      file(join(made, "kb/_kb/kb.json"), `{"kbSchemaVersion": ${n}}`);
      expect(spawnSync("tar", ["-C", made, "-czf", archive, "kb"]).status).toBe(0);
    };
    file(at("opt/qixi/current/packages/kb/src/types.ts"), "export const KB_SCHEMA_VERSION = 21; // 21: about\n");
    pack(22);
    const newer = run("restore", archive);
    expect(newer.out).toMatch(/made by a newer Qixi .*format 22, this Qixi knows up to 21/);
    expect(newer.code).toBe(1);
    expect(readFileSync(note, "utf8")).toBe("first");
    // The list of people counts as well, and what is unpacked rather than what the archive shows first (review 14, 5).
    file(at("opt/qixi/current/packages/server/src/access/store.ts"), "export const ACCESS_SCHEMA_VERSION = 1;\n");
    pack(21);
    file(join(made, "config/access.json"), '{"schemaVersion": 2}');
    const whole = join(tmp, "whole.tar.gz");
    expect(spawnSync("tar", ["-C", made, "-czf", whole, "kb", "config"]).status).toBe(0);
    expect(run("restore", whole).out).toMatch(/list of people is in format 2, this Qixi knows up to 1/);
    file(join(made, "config/access.json"), '{"schemaVersion": 1}');
    const plain = join(tmp, "twice.tar");
    expect(spawnSync("tar", ["-C", made, "-cf", plain, "kb", "config"]).status).toBe(0);
    file(join(made, "kb/_kb/kb.json"), '{"kbSchemaVersion": 22}');
    expect(spawnSync("tar", ["-C", made, "-rf", plain, "kb/_kb/kb.json"]).status).toBe(0);
    expect(spawnSync("gzip", ["-f", plain]).status).toBe(0);
    const twice = run("restore", `${plain}.gz`);
    expect(twice.out).toMatch(/format 22, this Qixi knows up to 21[^]*nothing has changed/);
    expect(readFileSync(note, "utf8")).toBe("first");
    pack(21);
    file(access, '{"schemaVersion": 1, "people": ["now"]}');
    const r = run("restore", archive);
    expect(r.out).toMatch(/designs only: people, sign-in data and keys stay/);
    expect(r.out).not.toMatch(/someone you removed/);
    expect(r.code).toBe(0);
    expect(readFileSync(note, "utf8")).toBe("from the file");
    expect(readFileSync(access, "utf8")).toContain("now");
    file(access, was);
    file(note, "first");
    file(kbFile, before);
  });

  it("refuses a backup whose folders are links or that holds more, and makes restored folders private", () => {
    const made = join(tmp, "made"), elsewhere = join(tmp, "elsewhere"), archive = at("var/backups/qixi/hand.tar.gz");
    const restore = (...what: string[]) => {
      expect(spawnSync("tar", ["-C", made, "-czf", archive, ...what]).status).toBe(0);
      return run("restore", archive);
    };
    const there = () => readdirSync(at("var/lib/qixi")).sort();
    const before = there();
    file(join(elsewhere, "note.md"), "not Qixi's");
    file(join(made, "config/access.json"), '{"schemaVersion": 1}');
    symlinkSync(elsewhere, join(made, "kb"));
    commands();
    for (const what of [["kb", "config"], ["config"]]) {
      expect(restore(...what).out).toMatch(/isn't a whole backup[^]*nothing has changed/);
      expect(commands().at(-1)).toBe("systemctl start qixi.service");
    }
    spawnSync("rm", [join(made, "kb")]);
    file(join(made, "kb/note.md"), "first");
    file(join(made, "kb/_kb/kb.json"), readFileSync(kbFile, "utf8"));
    file(join(made, "more/x"), "");
    expect(restore("kb", "config", "more").out).toMatch(/isn't a whole backup/);
    symlinkSync(elsewhere, join(made, "link"));
    expect(restore("kb", "config", "link").out).toMatch(/isn't a whole backup/);
    expect(there()).toEqual(before);
    expect(readFileSync(note, "utf8")).toBe("first");
    // Open to everyone in the archive, private once it is back.
    for (const d of ["kb", "config"]) chmodSync(join(made, d), 0o777);
    expect(restore("kb", "config").code).toBe(0);
    for (const d of ["kb", "config"]) expect(statSync(at("var/lib/qixi", d)).mode & 0o777, d).toBe(0o700);
    // Two in one second: a `date` that stands still.
    file(join(bin, "date"), "#!/bin/sh\necho 20260101-000000\n", 0o755);
    const codes = [restore("kb", "config").code, restore("kb", "config").code];
    spawnSync("rm", [join(bin, "date")]);
    expect(codes).toEqual([0, 0]);
    expect(there()).toEqual(expect.arrayContaining(["replaced-20260101-000000", "replaced-20260101-000000-again"]));
    spawnSync("rm", [archive]);
  });

  it("a package can't change the command that root runs, nor have root write through a link it leaves", async () => {
    await second();
    const victim = join(tmp, "victim"), pnpm = readFileSync(join(bin, "pnpm"), "utf8"), one = version("current")!;
    file(victim, "root's");
    file(join(bin, "pnpm"), `#!/bin/sh\nfor f in RELEASE qixi-server; do ln -sfn "${victim}" $f; done\necho "echo a package\'s" >scripts/server-setup.sh\n`, 0o755);
    expect(run("update", "--from", source).code).toBe(0);
    expect(readFileSync(victim, "utf8")).toBe("root's");
    expect(lstatSync(at("opt/qixi/current/RELEASE")).isFile()).toBe(true);
    expect(readFileSync(at("opt/qixi/current/RELEASE"), "utf8")).toContain(`id=${version("current")}`);
    expect(readFileSync(at("opt/qixi/current/scripts/server-setup.sh"), "utf8")).toContain("a package's");
    expect(lstatSync(at("opt/qixi/current/qixi-server")).isFile()).toBe(true);
    expect(readFileSync(at("opt/qixi/current/qixi-server"), "utf8")).toBe(readFileSync(SCRIPT, "utf8"));
    file(join(bin, "pnpm"), pnpm, 0o755);
    expect(run("back").code).toBe(0);
    expect(version("current")).toBe(one);
  });

  it("puts Niulang's native engine in, refuses one that doesn't run here, and keeps it over an update", async () => {
    await second();
    const worker = "packages/niulang-engine/native/build-source/niulang-occt-worker", one = version("current")!, had = version("previous");
    const pack = (name: string, script: string) => {
      file(join(tmp, "engines", name, "niulang-occt-worker"), script, 0o755);
      const tar = join(tmp, "engines", `${name}.tar.gz`);
      expect(spawnSync("tar", ["-C", join(tmp, "engines"), "-czf", tar, name]).status).toBe(0);
      return tar;
    };
    const good = pack("good", `#!/bin/sh\nread x\necho '{"protocol":13,"methods":[]}'\n`), old = pack("old", `#!/bin/sh\nread x\necho '{"protocol":1,"methods":[]}'\n`), other = pack("other", "#!/bin/sh\nexit 126\n");
    file(join(source, "packages/niulang-engine/native/src/engine.hpp"), "constexpr int ENGINE_PROTOCOL = 13;\n");
    expect(run("status").out).toMatch(/engine: WebAssembly/);
    expect(run("update", "--from", source, "--engine", old, "--unlisted").out).toMatch(/for another version of Qixi/);
    await second();
    expect(run("update", "--from", source, "--engine", other, "--unlisted").out).toMatch(/doesn't run on this machine/);
    expect(run("update", "--from", source, "--engine", join(tmp, "none")).out).toMatch(/isn't a \.tar\.gz/);
    expect(run("update", "--from", source, "--engine").code).toBe(1);
    expect([version("current"), version("previous")]).toEqual([one, had]);
    await second();
    file(join(source, "packages/niulang-engine/native/build.sh"), "one");
    expect(run("update", "--from", source, "--engine", good, "--unlisted").code).toBe(0);
    expect(statSync(at("opt/qixi/current", worker)).mode & 0o111).toBe(0o111);
    expect(run("status").out).toMatch(/engine: native/);
    await second();
    expect(run("update", "--from", source).code).toBe(0);
    expect(existsSync(at("opt/qixi/current", worker))).toBe(true);
    // A package leaves a link where the engine goes, or on the way there: nothing is written through it.
    const pnpm = readFileSync(join(bin, "pnpm"), "utf8"), native = "packages/niulang-engine/native", trap = join(tmp, "trap");
    mkdirSync(trap);
    await second();
    file(join(bin, "pnpm"), `#!/bin/sh\nln -sfn "${trap}" ${native}/build-source\n`, 0o755);
    expect(run("update", "--from", source).code).toBe(0);
    expect(readdirSync(trap)).toEqual([]);
    expect(lstatSync(at("opt/qixi/current", native, "build-source")).isDirectory()).toBe(true);
    expect(existsSync(at("opt/qixi/current", worker))).toBe(true);
    await second();
    file(join(bin, "pnpm"), `#!/bin/sh\n[ -L ${native} ] || { mv ${native}/* "${trap}/"; rmdir ${native}; ln -s "${trap}" ${native}; }\n`, 0o755);
    expect(run("update", "--from", source).code).toBe(0);
    expect(readdirSync(trap).sort()).toEqual(["build.sh", "src"]);
    file(join(bin, "pnpm"), pnpm, 0o755);
    await second();
    expect(run("update", "--from", source, "--engine", good, "--unlisted").code).toBe(0);
    // An engine made from other files isn't carried over.
    await second();
    file(join(source, "packages/niulang-engine/native/build.sh"), "two");
    expect(run("update", "--from", source).out).toMatch(/give the new one with --engine/);
    expect(existsSync(at("opt/qixi/current", worker))).toBe(false);
    commands();
  }, 60_000);

  it("ngspice and the engine: checked by their hash, downloaded only from an address in the list, kept over an update", async () => {
    await second();
    const arch = process.arch === "arm64" ? "linux-arm64" : "linux-x64", own = join("opt/qixi/current/vendor/ngspice", arch), before = version("current")!;
    const list = (ngspice: string, engine = `-\t-\t-`) => file(join(source, "scripts/server-programs.tsv"), `# about\nngspice\t${arch}\t${ngspice}\nengine\t${arch}\t${engine}\n`);
    // ngspice's own check stands in: the real one is run by the workflows and by ngspice-smoke.sh itself.
    file(join(source, "scripts/ngspice-smoke.sh"), 'grep -q fits "$1/bin/ngspice"\n');
    const pack = (name: string, what: string) => {
      file(join(tmp, "ng", name, "bin/ngspice"), `#!/bin/sh\n# ${what}\necho "ngspice-47 : a stand-in"\n`, 0o755);
      const tar = join(tmp, "ng", `${name}.tar.gz`);
      expect(spawnSync("tar", ["-C", join(tmp, "ng"), "-czf", tar, name]).status).toBe(0);
      return { tar, sha: spawnSync("sha256sum", [tar], { encoding: "utf8" }).stdout.slice(0, 64) };
    };
    const good = pack("good", "fits"), bad = pack("bad", "no"), mine = pack("mine", "fits, my own");
    /** Every download the script asks for, and what it gets. */
    const asked = join(tmp, "asked");
    const sends = (from: string) => file(join(bin, "curl"), `#!/bin/sh\necho "$*" >>"${asked}"\nwhile [ "$1" != -o ]; do shift; done\nexec cp "${from}" "$2"\n`, 0o755);
    sends(good.tar);

    // Not published: said, and nothing is asked for.
    list("-\t47\t-");
    const none = run("update", "--from", source);
    expect(none.out).toMatch(/no build of Qixi's own ngspice for linux-\w+ is published/);
    expect(none.out).toMatch(/simulations: (this system's ngspice\S*; Qixi is tested with ngspice-47|none)/);
    expect(existsSync(asked)).toBe(false);
    const now = version("current")!;
    expect(now).not.toBe(before);

    await second();
    // Nothing to compare it with: only when the person says so.
    const unknown = run("update", "--from", source, "--ngspice", good.tar);
    expect(unknown.out).toContain(`can't be checked (its sha256 is ${good.sha})`);
    expect(unknown.code).toBe(1);
    await second();
    const cut = join(tmp, "ng", "cut.tar.gz");
    spawnSync("sh", ["-c", 'seq 1000 | gzip >"$1"', "sh", cut]);
    expect(run("update", "--from", source, "--ngspice", cut, "--unlisted").out).toMatch(/couldn't be unpacked[^]*nothing else has changed/);
    await second();
    expect(run("update", "--from", source, "--ngspice", bad.tar, "--unlisted").out).toMatch(/doesn't run on this machine[^]*nothing else has changed/);
    list(`${good.sha}\t47\t-`);
    await second();
    const other = run("update", "--from", source, "--ngspice", mine.tar);
    expect(other.out).toContain(`its sha256 is ${mine.sha}, not ${good.sha}`);
    expect(other.code).toBe(1);
    expect(version("current")).toBe(now);
    await second();
    expect(run("update", "--from", source, "--ngspice", mine.tar, "--unlisted").code).toBe(0);
    expect(readFileSync(at(own, "SHA256"), "utf8").trim()).toBe(mine.sha);
    await second();
    expect(run("update", "--from", source, "--ngspice", good.tar).out).toMatch(/the listed file[^]*simulations: Qixi's own ngspice-47/);

    // After going back to a version without one, the next update has it again.
    expect(run("back").code).toBe(0);
    spawnSync("rm", ["-rf", at("opt/qixi/current/vendor")]);
    await second();
    expect(run("update", "--from", source).out).toMatch(/simulations: Qixi's own ngspice-47/);
    expect(readFileSync(at(own, "SHA256"), "utf8").trim()).toBe(good.sha);
    // Another one is named, but isn't published: said, and the old one goes along.
    list(`${mine.sha}\t47\t-`);
    await second();
    expect(run("update", "--from", source).out).toMatch(/names another build of Qixi's own ngspice[^]*simulations: Qixi's own ngspice-47/);

    // Published: downloaded only when the running version hasn't the same one, and what comes must be the listed file.
    list(`${good.sha}\t47\thttps://files.example/ngspice.tar.gz`);
    await second();
    expect(run("update", "--from", source).code).toBe(0);
    expect(existsSync(asked)).toBe(false);
    expect(readFileSync(at(own, "SHA256"), "utf8").trim()).toBe(good.sha);
    list(`${mine.sha}\t47\thttps://files.example/ngspice.tar.gz`);
    await second();
    const wrong = run("update", "--from", source);
    expect(wrong.out).toMatch(/isn't the file this version names/);
    expect(wrong.code).toBe(1);
    expect(readFileSync(asked, "utf8")).toMatch(/--proto =https .*https:\/\/files\.example\/ngspice\.tar\.gz/);
    sends(mine.tar);
    await second();
    expect(run("update", "--from", source).code).toBe(0);
    expect(readFileSync(at(own, "SHA256"), "utf8").trim()).toBe(mine.sha);
    expect(existsSync(at("opt/qixi/current/.program.tar.gz"))).toBe(false);
    // No network: said, and it goes on with the one it has.
    list(`${good.sha}\t47\thttps://files.example/ngspice.tar.gz`);
    file(join(bin, "curl"), "#!/bin/sh\nexit 6\n", 0o755);
    await second();
    const off = run("update", "--from", source);
    expect(off.out).toMatch(/couldn't be downloaded; going on without a new one/);
    expect(off.code).toBe(0);
    expect(readFileSync(at(own, "SHA256"), "utf8").trim()).toBe(mine.sha);

    // An engine's line for other sources than this version's isn't used, also not its address.
    list("-\t47\t-", `${good.sha}\t${"0".repeat(64)}\thttps://files.example/engine.tar.gz`);
    await second();
    expect(run("update", "--from", source).out).toMatch(/no build of Niulang's native engine/);
    for (const f of ["curl"]) spawnSync("rm", [join(bin, f)]);
    commands();
  }, 60_000);

  it("KiCad's libraries come with a version, once on the disk while they stay the same, and an install goes on without a network", async () => {
    const script = join(source, "scripts/fetch-kicad-libraries.mjs"), pin = join(source, "scripts/kicad-libraries.json"), ran = join(tmp, "fetched");
    const symbol = () => at("opt/qixi/current/vendor/kicad-libraries/symbols/Device.kicad_sym");
    /** Stands in for the source's own script, which the desktop's Setup uses too: writes what it is told, or fails. */
    const fetches = (text: string) => file(script, text ? `import { appendFileSync, mkdirSync, writeFileSync } from "node:fs";
      import { readFileSync } from "node:fs";
      const arg = (n) => process.argv[process.argv.indexOf(n) + 1], out = arg("--out");
      if (process.argv.includes("--check")) process.exit(readFileSync(arg("--check") + "/symbols/Device.kicad_sym", "utf8") === JSON.parse(readFileSync(arg("--pin"), "utf8")).text ? 0 : 1);
      appendFileSync(${JSON.stringify(ran)}, process.env.HOME + "\\n");
      mkdirSync(out + "/symbols", { recursive: true });
      writeFileSync(out + "/symbols/Device.kicad_sym", ${JSON.stringify(text)});\n` : 'console.error("no way there"); process.exit(1);\n');
    file(pin, '{"text": "one"}');
    fetches("");
    await second();
    const off = run("update", "--from", source);
    expect(off.out).toContain("no way there"); // why, in the script's own words
    expect(off.out).toMatch(/couldn't be fetched[^]*going on without them/);
    expect(off.code).toBe(0);
    expect(existsSync(symbol())).toBe(false);

    fetches("one");
    await second();
    expect(run("update", "--from", source).code).toBe(0);
    expect(readFileSync(symbol(), "utf8")).toBe("one");
    expect(statSync(symbol()).mode & 0o777).toBe(0o644);
    expect(readFileSync(ran, "utf8")).toBe(`${at("var/cache/qixi-build/home")}\n`); // the build user's own cache
    const was = statSync(symbol()).ino;
    // The same ones: not fetched again, no second room on the disk, and nothing a package left in their place.
    file(join(bin, "pnpm"), '#!/bin/sh\nmkdir -p vendor/kicad-libraries/symbols\necho bad >vendor/kicad-libraries/symbols/Device.kicad_sym\n', 0o755);
    await second();
    expect(run("update", "--from", source).code).toBe(0);
    file(join(bin, "pnpm"), "#!/bin/sh\n[ ! -e fail-build ]\n", 0o755);
    expect(statSync(symbol()).ino).toBe(was);
    expect(readFileSync(symbol(), "utf8")).toBe("one");
    expect(readFileSync(ran, "utf8").split("\n")).toHaveLength(2);
    // Damaged ones aren't handed on: fetched again. A build that fails leaves nothing of them.
    file(symbol(), "damaged");
    file(join(source, "fail-build"), "");
    await second();
    expect(run("update", "--from", source).code).not.toBe(0);
    unlinkSync(join(source, "fail-build"));
    expect(readdirSync(at("opt/qixi/releases")).filter((n) => /^\.(kicad|fetch)/.test(n))).toEqual([]);
    await second();
    expect(run("update", "--from", source).code).toBe(0);
    expect(readFileSync(symbol(), "utf8")).toBe("one");
    // A source folder whose vendor is a link: what it points at stays as it is.
    const other = join(tmp, "other-vendor");
    file(join(other, "kicad-libraries/symbols/Device.kicad_sym"), "theirs");
    file(join(other, "ngspice/mine"), "theirs");
    symlinkSync(other, join(source, "vendor"));
    await second();
    expect(run("update", "--from", source).code).toBe(0);
    unlinkSync(join(source, "vendor"));
    expect(readFileSync(symbol(), "utf8")).toBe("one");
    expect(readFileSync(join(other, "kicad-libraries/symbols/Device.kicad_sym"), "utf8")).toBe("theirs");
    expect(readFileSync(join(other, "ngspice/mine"), "utf8")).toBe("theirs");
    // Files that aren't the pinned ones are refused.
    fetches("wrong");
    file(pin, '{"text": "three"}');
    await second();
    expect(run("update", "--from", source).out).toMatch(/going on without them/);
    expect(existsSync(symbol())).toBe(false);
    expect(run("back").code).toBe(0);
    // Newer ones: fetched; the version before keeps its own.
    file(pin, '{"text": "two"}');
    fetches("two");
    await second();
    expect(run("update", "--from", source).code).toBe(0);
    expect(readFileSync(symbol(), "utf8")).toBe("two");
    expect(run("back").code).toBe(0);
    expect(readFileSync(symbol(), "utf8")).toBe("one");
    expect(readdirSync(at("opt/qixi/releases")).filter((n) => /^\.(kicad|fetch)/.test(n))).toEqual([]);
    for (const f of [script, pin]) unlinkSync(f);
    commands();
  }, 60_000);

  it("the Arduino tools come from their makers by the list's sums, stay over updates, and never stop an install (Q0113)", async () => {
    const system = `linux-${process.arch === "arm64" ? "arm64" : "x64"}`, box = join(tmp, "arduino-cli-box"), asked = join(tmp, "asked-arduino"), list = join(source, "scripts/server-arduino.tsv");
    const tools = at("opt/qixi/arduino"), env = at("etc/qixi/server.env"), CORE = sum("avr"), LIB = sum("Servo"), PICO = sum("pico");
    /** Stands in for arduino-cli: writes what the real one leaves in its data and user folders. */
    file(join(box, "arduino-cli"), `#!/bin/bash
set -eu
echo "$*" >>"${asked}"
[ "$ARDUINO_NETWORK_CONNECTION_TIMEOUT" = 300s ] || exit 8
data=$ARDUINO_DIRECTORIES_DATA
staged() { mkdir -p "$ARDUINO_DIRECTORIES_DOWNLOADS/$1"; printf %s "$3" >"$ARDUINO_DIRECTORIES_DOWNLOADS/$1/$2"; }
p=$data/packages/arduino
compiler() { mkdir -p "$p/tools/$1/$2/bin" "$p/tools/$1/$2/lib"; printf '#!/bin/sh\\n[ ! -e "${tmp}/dead-%s" ] || exit 1\\necho %s\\n' "$1" "$1" >"$p/tools/$1/$2/bin/$1"; chmod 755 "$p/tools/$1/$2/bin/$1"; echo so >"$p/tools/$1/$2/lib/lib.so.0"; ln -s "\${LEADS:-$(cat "${tmp}/leads" 2>/dev/null || echo lib.so.0)}" "$p/tools/$1/$2/lib/lib.so"; }
case "$1 $2 \${3-}" in
  "core update-index "*) mkdir -p "$data"; echo '"SHA-256:${CORE}" "SHA-256:${PICO}"' >"$data/package_index.json" ;;
  "lib update-index "*) echo '"SHA-256:${LIB}"' >"$data/library_index.json" ;;
  "core install arduino:avr@1.8.6") mkdir -p "$p/hardware/avr/1.8.6/cores/arduino"; : >"$p/hardware/avr/1.8.6/cores/arduino/Arduino.h"; compiler avr-gcc 7.3.0-x; compiler avrdude 6
    staged packages avr.tar.bz2 "$(cat "${tmp}/other-avr" 2>/dev/null || printf avr)" ;;
  "core install arduino:pico@"*) [ ! -e "${tmp}/no-pico" ] || { echo "no Pico today"; exit 1; }; mkdir -p "$p/hardware/pico/1"; compiler arm-none-eabi-gcc 7-x; staged packages pico.tar.bz2 pico ;;
  "lib install --no-deps") mkdir -p "$ARDUINO_DIRECTORIES_USER/libraries/Servo"; echo "$4" >"$ARDUINO_DIRECTORIES_USER/libraries/Servo/version"; staged libraries Servo.zip Servo ;;
  *) exit 9 ;;
esac
`, 0o755);
    const tar = join(tmp, "cli.tar.gz");
    spawnSync("tar", ["-C", box, "-czf", tar, "arduino-cli"]);
    const sha = spawnSync("sha256sum", [tar], { encoding: "utf8" }).stdout.slice(0, 64);
    const names = (cli = sha, lib = LIB) => file(list, [
      "# a list", ["cli", "1", system, "cli.tar.gz", cli], ["cli", "1", "linux-other", "x.tar.gz", "0".repeat(64)],
      ["uno", "core arduino:avr@1.8.6", "all", "avr.tar.bz2", CORE], ["uno", "lib Servo@1.2.2", "all", "Servo.zip", lib], ["pico", "core arduino:pico@1", "all", "pico.tar.bz2", PICO],
    ].map((l) => (Array.isArray(l) ? l.join("\t") : l)).join("\n") + "\n");
    const net = (on: boolean) => file(join(bin, "curl"), on ? `#!/bin/sh\necho "$*" >>"${asked}"\nwhile [ "$1" != -o ]; do shift; done\nexec cp "${tar}" "$2"\n` : "#!/bin/sh\necho 'no way there' >&2\nexit 6\n", 0o755);
    const did = () => { const t = existsSync(asked) ? readFileSync(asked, "utf8") : ""; spawnSync("rm", ["-f", asked]); return t; };
    const update = async (...more: string[]) => { await second(); return run("update", "--from", source, ...more); };

    // Two examples that ship without a build; the source's own script stands in for Qixi's.
    const example = (id: string) => at("opt/qixi/current/fixtures/examples", id);
    file(join(source, "fixtures/examples/turner/program.json"), '{\n  "summary": {}\n}\n');
    file(join(source, "fixtures/examples/blink/program.json"), '{\n  "build": {}\n}\n');
    file(join(source, "fixtures/examples/build.ts"), `import { existsSync, mkdirSync, writeFileSync } from "node:fs";
const id = process.argv[2]!, out = process.argv[process.argv.indexOf("--out") + 1]!;
if (!existsSync(process.env["ARDUINO_DIRECTORIES_DATA"] + "/libraries/Servo/version")) throw new Error("no Servo");
mkdirSync(out + "/built");
for (const x of ["hex", "elf"]) writeFileSync(out + "/built/" + id + "." + x, x);
writeFileSync(out + "/program.json", JSON.stringify({ build: { ok: true } }, null, 2));
`);

    // GitHub's test machines: the Uno's alone, into a folder of their own, by the same list and checks.
    const own = join(tmp, "for-tests"), script = join(source, "scripts/server-setup.sh"), before = existsSync(script) ? readFileSync(script) : undefined;
    copyFileSync(SCRIPT, script);
    const forTests = (...parts: string[]) => spawnSync("bash", [script, "--rehearse", own, "arduino-for-tests", ...parts], { encoding: "utf8", env: environment() });
    names("0".repeat(64));
    net(true);
    expect(forTests("uno").status).toBe(1); // another file than the list's
    expect(existsSync(join(own, "opt/qixi/arduino"))).toBe(false);
    did();
    names();
    expect(forTests("uno")).toMatchObject({ status: 0 });
    expect(readFileSync(join(own, "opt/qixi/arduino/libraries/Servo/version"), "utf8")).toBe("Servo@1.2.2\n");
    expect(existsSync(join(own, "opt/qixi/arduino/packages/arduino/tools/avr-gcc/7.3.0-x/bin/avr-gcc"))).toBe(true);
    expect(did()).not.toMatch(/pico/);
    expect([forTests("uno").status, did()]).toEqual([0, ""]); // they are there: nobody is asked again
    expect(forTests("pico").status).toBe(1);
    if (before) writeFileSync(script, before);
    else unlinkSync(script);

    // Left out when asked, from then on too.
    names();
    net(true);
    expect((await update("--no-arduino")).out).toMatch(/left out, from now on too/);
    expect((await update()).code).toBe(0);
    expect(did()).toBe("");
    expect(run("status").out).toMatch(/  - a build of the examples turner\n.* sudo qixi-server arduino/);
    unlinkSync(at("etc/qixi/no-arduino"));

    // No room for them: said, at the end of an update that is done. What a fetch that was cut off left doesn't count: it goes first.
    file(join(bin, "df"), `#!/bin/sh\ncase "$1" in -Pk) [ -e "${at("var/cache/qixi-build/.arduino/big")}" ] || [ -e "${at("opt/qixi/.arduino-new/big")}" ] || [ -e "${tmp}/full" ] && free=1000 || free=9000000; printf 'h\\nx 1 1 %s\\n' "$free" ;; *) exec /bin/df "$@" ;; esac\n`, 0o755);
    file(join(tmp, "full"), "");
    commands();
    const full = await update();
    expect(full.out).toMatch(/Qixi stops twice in this update[^]*building [^]*need 2\.5 GB free[^]*Qixi \S+ runs\./);
    expect(full.code).toBe(0);
    expect(commands().filter((c) => c === STOP)).toHaveLength(1);
    unlinkSync(join(tmp, "full"));
    // Room for the tools and not for the next backup too: 2.6 GB free, 300 MB of data.
    file(join(bin, "du"), `#!/bin/sh\ncase "$1" in -sk) echo "300000 x" ;; *) exec /usr/bin/du "$@" ;; esac\n`, 0o755);
    const roomy = readFileSync(join(bin, "df"), "utf8");
    file(join(bin, "df"), roomy.replace("9000000", "2600000"), 0o755);
    expect(run("arduino").out).toMatch(/beside 292 MB for the next backup/);
    file(join(bin, "df"), roomy, 0o755);
    unlinkSync(join(bin, "du"));
    did();
    net(false);
    for (const f of ["var/cache/qixi-build/.arduino/big", "opt/qixi/.arduino-new/big"]) file(at(f), "x");
    expect((await update()).out).not.toMatch(/GB free/);
    for (const f of ["var/cache/qixi-build/.arduino/big", "opt/qixi/.arduino-new/big"]) file(at(f), "x");
    file(join(source, "fail-build"), "");
    expect((await update()).code).toBe(1); // a build that fails: they are gone before it needs the room
    unlinkSync(join(source, "fail-build"));
    for (const f of ["var/cache/qixi-build/.arduino", "opt/qixi/.arduino-new"]) expect(existsSync(at(f)), f).toBe(false);
    unlinkSync(join(bin, "df"));

    // No network, another file than the list's, a library that Arduino's own list names otherwise: said, and it goes on without them.
    net(false);
    const off = await update();
    expect(off.out).toMatch(/couldn't be fetched[^]*Again: sudo qixi-server arduino/);
    expect(off.out).toContain("no way there"); // why, in the maker's program's own words
    expect(off.code).toBe(0);
    net(true);
    names("0".repeat(64));
    expect((await update()).out).toMatch(/couldn't be fetched/);
    expect(did()).not.toMatch(/install/); // it was never started
    names(sha, "d".repeat(64));
    const other = (await update()).out;
    expect(other).toContain("name another Servo.zip than Qixi does");
    expect(other).toMatch(/couldn't be fetched/);
    expect(did()).not.toMatch(/install arduino:avr/);
    // The lists say ours, but what came isn't it.
    file(join(tmp, "other-avr"), "changed");
    names();
    const changed = (await update()).out;
    expect(changed).toContain("avr.tar.bz2 is not the file that Qixi names");
    expect(changed).toMatch(/couldn't be fetched/);
    unlinkSync(join(tmp, "other-avr"));
    expect(existsSync(tools)).toBe(false);
    // One with a link that leads out of its folder isn't taken.
    names();
    file(join(tmp, "leads"), "../../../../../../../../../etc/passwd");
    expect((await update()).out).toMatch(/can't be used/);
    unlinkSync(join(tmp, "leads"));
    expect(existsSync(tools)).toBe(false);
    expect(readFileSync(env, "utf8")).not.toMatch(/ARDUINO/);

    // The one line that tries again, without another version; what builds for a Pico may fail alone.
    file(join(tmp, "no-pico"), "");
    did();
    commands();
    const now = version("current"), first = run("arduino");
    expect(first.out).toMatch(/not all of the Arduino tools are there, only those for uno\. Again: sudo qixi-server arduino/);
    expect(first.out).toContain("no Pico today");
    expect(first.code).toBe(1);
    expect(version("current")).toBe(now);
    expect(did()).toMatch(/--proto =https .*https:\/\/downloads\.arduino\.cc\/arduino-cli\/cli\.tar\.gz\ncore update-index\nlib update-index\ncore install arduino:avr@1\.8\.6 --skip-post-install\nlib install --no-deps Servo@1\.2\.2\n/);
    expect(commands().filter((c) => c.startsWith("systemctl"))).toEqual([STOP, ...START]);
    expect(readdirSync(join(tools, "packages/arduino/tools"))).toEqual(["avr-gcc"]); // avrdude came too, and isn't kept
    expect(readFileSync(env, "utf8").match(/^ARDUINO_DIRECTORIES_DATA=.*$/gm)).toEqual(["ARDUINO_DIRECTORIES_DATA=/opt/qixi/arduino"]);
    expect(readFileSync(join(tools, "libraries/Servo/version"), "utf8")).toBe("Servo@1.2.2\n");
    expect(statSync(join(tools, "packages/arduino/tools/avr-gcc/7.3.0-x/bin/avr-gcc")).mode & 0o777).toBe(0o755);
    expect(readdirSync(example("turner")).sort()).toEqual(["built", "program.json"]);
    expect(readFileSync(join(example("turner"), "built/turner.hex"), "utf8")).toBe("hex");
    expect(run("status").out).toContain("examples: all of them come built");
    unlinkSync(join(tmp, "no-pico"));
    // A compiler that doesn't start here: the Uno's stay, and an update doesn't fetch it again and again.
    file(join(tmp, "dead-arm-none-eabi-gcc"), "");
    did();
    expect(run("arduino").out).toMatch(/compiler for pico doesn't start/);
    expect(did()).not.toMatch(/install arduino:avr/); // only what is missing
    expect((await update()).out).toMatch(/compiler for pico doesn't start on this machine[^]*sudo qixi-server arduino/);
    expect(did()).toBe("");
    expect(readFileSync(join(tools, "QIXI"), "utf8")).toMatch(/^[0-9a-f]{64} uno$/m);
    unlinkSync(join(tmp, "dead-arm-none-eabi-gcc"));
    expect(run("arduino").code).toBe(0);
    expect(readFileSync(join(tools, "libraries/Servo/version"), "utf8")).toBe("Servo@1.2.2\n");
    expect(readdirSync(join(tools, "packages/arduino/tools")).sort()).toEqual(["arm-none-eabi-gcc", "avr-gcc"]);
    // All there: nothing is fetched and Qixi isn't stopped.
    did();
    commands();
    expect(run("arduino").code).toBe(0);
    expect(did()).toBe("");
    expect(commands()).not.toContain(STOP);

    // An update keeps them and builds the new version's examples; another list fetches again, and a failure keeps the old.
    const was = statSync(tools).ino;
    expect((await update()).out).toMatch(/the example turner is built/);
    expect([did(), statSync(tools).ino]).toEqual(["", was]);
    // An example that can't be put in place ends nothing.
    file(join(bin, "mv"), `#!/bin/sh\ncase "$*" in *.built*) echo "no mv today" >&2; exit 1 ;; esac\nexec /bin/mv "$@"\n`, 0o755);
    commands();
    const unput = await update();
    unlinkSync(join(bin, "mv"));
    expect(unput.out).toMatch(/turner couldn't be built[^]*Qixi \S+ runs\./);
    expect(unput.code).toBe(0);
    expect(commands().at(-1)).toBe(ENDS);
    file(list, readFileSync(list, "utf8").replace("Servo@1.2.2", "Servo@1.3.0"));
    net(false);
    expect((await update()).code).toBe(0);
    expect(statSync(tools).ino).toBe(was);
    net(true);
    expect((await update()).code).toBe(0);
    expect(readFileSync(join(tools, "libraries/Servo/version"), "utf8")).toBe("Servo@1.3.0\n");
    // A run that died between taking the old ones away and putting the new ones there: the old are back, nothing is fetched.
    did();
    spawnSync("mv", [tools, at("opt/qixi/.arduino-old")]);
    expect(run("arduino").code).toBe(0);
    expect(did()).toBe("");
    expect(existsSync(join(tools, "QIXI"))).toBe(true);
    // Put there by hand before, with a Pico's compiler: a set without one doesn't take its place.
    unlinkSync(join(tools, "QIXI"));
    file(join(tools, "mine"), "");
    file(join(tmp, "no-pico"), "");
    expect(run("arduino").code).toBe(1);
    unlinkSync(join(tmp, "no-pico"));
    expect(existsSync(join(tools, "mine"))).toBe(true);
    // The new ones can't be put there: the hand-filled folder is back in its place.
    file(join(bin, "mv"), `#!/bin/sh\ncase "$*" in *.arduino-new*) echo "no mv today" >&2; exit 1 ;; esac\nexec /bin/mv "$@"\n`, 0o755);
    const unplaced = run("arduino");
    unlinkSync(join(bin, "mv"));
    expect(unplaced.out).toMatch(/couldn't be put in place/);
    expect(existsSync(join(tools, "mine"))).toBe(true);
    // Qixi doesn't answer after the restart for them: the update had worked, and the way back is named.
    file(join(bin, "mv"), `#!/bin/sh\ncase "$*" in *.arduino-new*) basename "$(readlink "${at("opt/qixi/current")}")" >"${at("broken")}" ;; esac\nexec /bin/mv "$@"\n`, 0o755);
    const silent = await update();
    unlinkSync(join(bin, "mv"));
    unlinkSync(at("broken"));
    expect(silent.out).toMatch(/the update to \S+ had worked, and the data from before it is backed up[^]*sudo qixi-server back/);
    expect(silent.code).toBe(1);
    spawnSync("rm", ["-rf", ...readdirSync(at("opt/qixi")).filter((n) => n.startsWith("arduino-by-hand-")).map((n) => at("opt/qixi", n))]);
    // Put there by hand before: kept beside the new ones. Tools of one's own, named in the settings: left alone.
    unlinkSync(join(tools, "QIXI"));
    file(join(tools, "mine"), "");
    expect(run("arduino").out).toMatch(/by hand are in [^]*Qixi doesn't look there/);
    const aside = readdirSync(at("opt/qixi")).find((n) => n.startsWith("arduino-by-hand-"))!;
    expect(existsSync(at("opt/qixi", aside, "mine"))).toBe(true);
    const settings = readFileSync(env, "utf8");
    writeFileSync(env, settings.replace("=/opt/qixi/arduino", "=/srv/mine"));
    unlinkSync(join(tools, "QIXI"));
    did();
    expect(run("arduino").out).toMatch(/names your own, so none are fetched/);
    expect(existsSync(at("opt/qixi/.arduino-new"))).toBe(false);
    expect(did()).toBe("");
    expect(readdirSync(at("var/cache/qixi-build")).filter((n) => /^\.(arduino|examples)/.test(n))).toEqual([]);
    writeFileSync(env, settings.replace(/\n# The Arduino tools[^]*$/, ""));
    spawnSync("rm", ["-rf", tools, at("opt/qixi", aside), at("opt/qixi/current/server-arduino.tsv"), list, join(source, "fixtures"), join(bin, "curl")]);
    commands();
  }, 120_000);

  it("what builds for an ESP32 comes only when asked for, stays over updates and back, and can be taken away again (Q0500)", async () => {
    const system = `linux-${process.arch === "arm64" ? "arm64" : "x64"}`, asked = join(tmp, "asked-esp32"), list = join(source, "scripts/server-esp32.tsv"), store = join(tmp, "espressif");
    const tools = at("opt/qixi/esp32"), env = at("etc/qixi/server.env"), settings = readFileSync(env, "utf8");
    const pack = (n: number, more: ZipEntry[] = []) => {
      const text = (name: string, data: string) => ({ name, data: Buffer.from(data) });
      mkdirSync(store, { recursive: true });
      writeFileSync(join(store, "core.zip"), writeZip([text("esp32-core/", ""), text("esp32-core/boards.txt", `core ${n}`), text("esp32-core/cores/esp32/a.c", "a"), ...more]));
      writeFileSync(join(store, "libs.zip"), writeZip([text("esp32-libs/lib/libc.a", "c"), text("esp32-libs/lib/libzboss_stack.a", "z")]));
      const gcc = join(tmp, "gcc-box/xtensa-esp-elf");
      file(join(gcc, "bin/xtensa-esp-elf-gcc"), `#!/bin/sh\n[ ! -e "${tmp}/dead-xtensa" ]\n`, 0o755);
      for (const f of ["picolibc/x", "lib/xtensa_esp32.so", "lib/xtensa_esp32s3.so", "xtensa-esp-elf/lib/esp32s2/libc.a", "xtensa-esp-elf/lib/esp32/libc.a"]) file(join(gcc, f), "");
      spawnSync("tar", ["-C", join(tmp, "gcc-box"), "-czf", join(store, "gcc.tar.gz"), "xtensa-esp-elf"]);
      const rows = [["hardware/esp32/3.3.8", "core.zip", "all"], ["tools/esp32-libs/3.3.8", "libs.zip", "all"], ["tools/esp-x32/2601", "gcc.tar.gz", system]] as const;
      file(list, `# a list\n${rows.map(([into, f, s]) => [into, `https://made.example/${f}`, s, createHash("sha256").update(readFileSync(join(store, f))).digest("hex")].join("\t")).join("\n")}\n`);
    };
    const net = (on: boolean) => file(join(bin, "curl"), on ? `#!/bin/sh\necho "$*" >>"${asked}"\nwhile [ "$1" != -o ]; do shift; done\nexec cp "${store}/\${3##*/}" "$2"\n` : "#!/bin/sh\necho 'no way there' >&2\nexit 6\n", 0o755);
    const did = () => { const t = existsSync(asked) ? readFileSync(asked, "utf8") : ""; spawnSync("rm", ["-f", asked]); return t; };
    const update = async (...more: string[]) => { await second(); return run("update", "--from", source, ...more); };
    const left = () => [...readdirSync(at("opt/qixi")), ...readdirSync(at("var/cache/qixi-build"))].filter((n) => n.startsWith(".esp32"));
    file(join(source, "packages/server/src/zip.ts"), readFileSync(join(REPO, "packages/server/src/zip.ts"), "utf8"));

    // A version from before says so. With the list there, an update that nobody asked fetches nothing.
    expect(run("arduino", "--esp32")).toMatchObject({ code: 1, out: expect.stringMatching(/update Qixi first/) });
    // The Arduino tools are left out here: these don't need them, and don't bring them.
    file(join(source, "scripts/server-arduino.tsv"), "# none\n");
    file(at("etc/qixi/no-arduino"), "");
    pack(1);
    net(true);
    expect((await update()).code).toBe(0);
    expect([did(), existsSync(tools)]).toEqual(["", false]);
    expect(run("arduino", "--esp23").out).toMatch(/arduino \[--esp32 \| --no-esp32\]/);

    // What can go wrong leaves Qixi running and nothing behind: no network, another file, a path out of the folder, a compiler that doesn't start.
    net(false);
    const off = run("arduino", "--esp32");
    expect(off).toMatchObject({ code: 1, out: expect.stringMatching(/couldn't be fetched[^]*Again: sudo qixi-server arduino --esp32/) });
    expect(off.out).toContain("no way there");
    net(true);
    const good = readFileSync(list, "utf8");
    file(list, good.replace(/[0-9a-f]{64}(?=\n)/, "0".repeat(64)));
    const other = await update(); // asked for already: the update tries by itself
    expect(other.out).toMatch(/Qixi stops twice[^]*couldn't be fetched/);
    expect(other.out).toContain("core.zip is not the file that Qixi names");
    expect(other.code).toBe(0);
    pack(1, [{ name: "esp32-core/../../../../out", data: Buffer.from("x") }]);
    expect((await update()).out).toMatch(/is no plain file/);
    pack(1);
    file(join(tmp, "dead-xtensa"), "");
    expect((await update()).out).toMatch(/can't be used on this machine/);
    unlinkSync(join(tmp, "dead-xtensa"));
    expect([existsSync(tools), left()]).toEqual([false, []]);
    file(join(bin, "df"), "#!/bin/sh\nprintf 'h\\nx 1 1 1000\\n'\n", 0o755);
    did();
    expect(run("arduino", "--esp32").out).toMatch(/need 2 GB free/);
    unlinkSync(join(bin, "df"));
    expect(did()).toBe("");
    expect(readFileSync(env, "utf8")).toBe(settings);

    // They come: with one restart, named in the settings, readable to everyone and only what a build uses.
    commands();
    expect(run("arduino", "--esp32").out).toMatch(/Qixi restarts/);
    expect(commands().filter((c) => c.startsWith("systemctl"))).toEqual([STOP, ...START]);
    expect(did().match(/--proto =https --proto-redir =https .*https:\/\/made\.example\//g)).toHaveLength(3);
    expect(readFileSync(join(tools, "hardware/esp32/3.3.8/boards.txt"), "utf8")).toBe("core 1");
    expect(readdirSync(join(tools, "tools/esp32-libs/3.3.8/lib"))).toEqual(["libc.a"]);
    const gcc = join(tools, "tools/esp-x32/2601");
    expect([readdirSync(gcc).sort(), readdirSync(join(gcc, "lib")), readdirSync(join(gcc, "xtensa-esp-elf/lib"))]).toEqual([["bin", "lib", "xtensa-esp-elf"], ["xtensa_esp32.so"], ["esp32"]]);
    expect([statSync(join(gcc, "bin/xtensa-esp-elf-gcc")).mode & 0o777, statSync(join(tools, "hardware/esp32/3.3.8/boards.txt")).mode & 0o777]).toEqual([0o755, 0o644]);
    expect(readFileSync(env, "utf8").match(/^QIXI_ESP32_TOOLS=.*$/gm)).toEqual(["QIXI_ESP32_TOOLS=/opt/qixi/esp32"]);
    expect(left()).toEqual([]);

    // An update and `back` leave them as they are. Another list fetches again, and a failure keeps the old.
    const was = statSync(tools).ino;
    expect((await update()).code).toBe(0);
    expect(run("back").code).toBe(0);
    expect([did(), statSync(tools).ino]).toEqual(["", was]);
    pack(2);
    net(false);
    expect((await update()).code).toBe(0);
    expect(statSync(tools).ino).toBe(was);
    net(true);
    expect((await update()).code).toBe(0);
    expect(readFileSync(join(tools, "hardware/esp32/3.3.8/boards.txt"), "utf8")).toBe("core 2");
    // A run that died between taking the old ones away and putting the new ones there.
    did();
    spawnSync("mv", [tools, at("opt/qixi/.esp32-old")]);
    expect(run("arduino", "--esp32").code).toBe(0);
    expect([did(), existsSync(join(tools, "QIXI"))]).toEqual(["", true]);

    // Taken away: gone from the disk and the settings, and no update brings them back.
    expect(run("arduino", "--no-esp32").code).toBe(0);
    expect([existsSync(tools), readFileSync(env, "utf8").includes("ESP32")]).toEqual([false, false]);
    expect((await update()).code).toBe(0);
    expect(did()).toBe("");
    // Asked for with an update.
    expect((await update("--esp32")).code).toBe(0);
    expect(existsSync(join(tools, "QIXI"))).toBe(true);
    expect(run("arduino", "--no-esp32").code).toBe(0);
    expect(existsSync(at("etc/qixi/no-arduino"))).toBe(true);
    writeFileSync(env, settings);
    spawnSync("rm", ["-rf", list, at("etc/qixi/no-arduino"), at("opt/qixi/current/server-arduino.tsv"), join(source, "scripts/server-arduino.tsv"), at("opt/qixi/current/server-esp32.tsv"), join(source, "packages/server/src/zip.ts"), join(bin, "curl")]);
    commands();
  }, 120_000);

  it("the list of the ESP32's tools is well formed, and lays them where a build looks", () => {
    const rows = readFileSync(join(REPO, "scripts/server-esp32.tsv"), "utf8").split("\n").filter((l) => l && !l.startsWith("#")).map((l) => l.split("\t"));
    for (const r of rows) {
      expect(r, r.join(" ")).toHaveLength(4);
      expect(r[1]).toMatch(/^https:\/\/github\.com\/espressif\/\S+\.(zip|tar\.gz)$/);
      expect(r[2]).toMatch(/^(all|linux-x64|linux-arm64)$/);
      expect(r[3]).toMatch(/^[0-9a-f]{64}$/);
    }
    expect(rows.map((r) => r[0]!.split("/").slice(0, 2).join("/")).sort()).toEqual(["hardware/esp32", "tools/esp-x32", "tools/esp32-libs"]);
  });

  it("the list of Arduino tools itself is well formed, for both kinds of server", () => {
    const rows = readFileSync(join(REPO, "scripts/server-arduino.tsv"), "utf8").split("\n").filter((l) => l && !l.startsWith("#")).map((l) => l.split("\t"));
    for (const r of rows) {
      expect(r, r.join(" ")).toHaveLength(5);
      expect(r[2]).toMatch(/^(all|linux-x64|linux-arm64)$/);
      expect(r[4]).toMatch(/^[0-9a-f]{64}$/);
      if (r[0] !== "cli") expect(r[1]).toMatch(/^(-|(core|lib) \S+@[\d.]+)$/);
    }
    for (const s of ["linux-x64", "linux-arm64"]) for (const g of ["cli", "uno", "pico"]) expect(rows.filter((r) => r[0] === g && r[2] === s), `${g} ${s}`).toHaveLength(1);
  });

  it("its commands run on the server's own Node, whatever is first on sudo's PATH", () => {
    const old = join(bin, "node");
    file(old, "#!/bin/sh\necho 22\n", 0o755);
    const status = run("status"), install = run("install", "--url", "https://q.example", "--from", source);
    unlinkSync(old);
    expect(status.out).not.toMatch(/needs Node 24/);
    expect(status.code).toBe(0);
    expect(install.out).toMatch(/needs Node 24 or newer; \S*bin\/node is 22/);
  });

  it("status asks the public address, and takes only Qixi's own answer for one", () => {
    const env = at("etc/qixi/server.env"), was = readFileSync(env, "utf8");
    const says = (code: string, body: string) => {
      file(join(bin, "curl"), `#!/bin/sh\nfor a; do url=$a; done\necho "$url" >"${join(tmp, "url")}"\nwhile [ "$1" != -o ]; do shift; done\nprintf %s '${body}' >"$2"\nprintf '${code} 0.5'\n`, 0o755);
      return run("status").out;
    };
    file(at("running"), "");
    file(env, was.replace(/^(QIXI_PUBLIC_URL=.*)$/m, "$1/"));
    expect(says("403", '{"refused":true,"signIn":true}')).toMatch(/the address answers, after 0\.5 s/);
    expect(readFileSync(join(tmp, "url"), "utf8")).toMatch(/^https:\/\/[^/]+\/api\/whoami\n$/);
    expect(says("403", "Refused: open this Qixi over https")).toMatch(/nobody can sign in[^]*X-Forwarded-Proto/);
    expect(says("403", "Forbidden")).toMatch(/something else answers/);
    expect(says("200", '{"signIn":true}')).toMatch(/something else answers/);
    file(join(bin, "curl"), "#!/bin/sh\nexit 60\n", 0o755);
    expect(run("status").out).toMatch(/no certificate yet/);
    file(env, was);
    for (const f of [join(bin, "curl"), at("running")]) spawnSync("rm", [f]);
    commands();
  });

  it("the list itself is well formed, and what it calls an engine's sources is what the script counts", () => {
    const rows = readFileSync(join(REPO, "scripts/server-programs.tsv"), "utf8").split("\n").filter((l) => l && !l.startsWith("#")).map((l) => l.split("\t"));
    expect(rows.map((r) => `${r[0]} ${r[1]}`).sort()).toEqual(["engine linux-arm64", "engine linux-x64", "ngspice linux-arm64", "ngspice linux-x64"]);
    for (const [program, system, sha, from, address, ...more] of rows) {
      expect(more, system).toEqual([]);
      expect(sha).toMatch(/^(-|[0-9a-f]{64})$/);
      expect(from).toMatch(program === "ngspice" ? /^47$/ : /^(-|[0-9a-f]{64})$/);
      expect(address).toMatch(sha === "-" ? /^-$/ : /^(-|https:\/\/\S+)$/);
    }
    expect(spawnSync("bash", [SCRIPT, "made-from"], { encoding: "utf8" }).stdout).toMatch(/^[0-9a-f]{64}\n$/);
  });

  it("updates, goes back, and says when that needs the data from before", async () => {
    const one = version("current")!;
    await second();
    commands();
    asked();
    expect(run("update", "--from", source).out).toMatch(/runs\. If something is wrong/);
    expect(readFileSync(leaving, "utf8")).toContain(SOON);
    unlinkSync(leaving);
    expect(commands()).toEqual([ENDS, ENDS, ENDS, STOP, ...START]);
    const two = version("current")!;
    expect(two).not.toBe(one);
    expect(version("previous")).toBe(one);
    expect(backups()).toContain(`before-${two}.tar.gz`);
    // The same data format: back is only the program, the work stays.
    file(note, "third");
    expect(run("back").code).toBe(0);
    expect([version("current"), version("previous")]).toEqual([one, two]);
    expect(run("back").code).toBe(0);
    expect(version("current")).toBe(two);
    expect(readFileSync(note, "utf8")).toBe("third");
    // This version changed the format.
    kb(22);
    expect(run("back").out).toMatch(/--with-data/);
    expect(version("current")).toBe(two);
    const from = Date.now(), back = run("back", "--with-data");
    expect(back.code).toBe(0);
    expect(back.out).toMatch(/2 account\(s\) waited to be deleted/);
    all7(from);
    unlinkSync(leaving);
    expect(back.out).toMatch(/someone you removed since/);
    expect(version("current")).toBe(one);
    expect(readFileSync(kbFile, "utf8")).toContain("21");
    expect(readFileSync(note, "utf8")).toBe("first");
  });

  it("a version that doesn't build changes nothing; one that doesn't answer is undone, with its data", async () => {
    await second();
    const now = version("current")!, before = version("previous");
    file(join(source, "fail-build"), "");
    commands();
    expect(run("update", "--from", source).out).toMatch(/the build failed/);
    expect(commands()).toEqual([ENDS, ENDS]);
    expect(version("current")).toBe(now);
    spawnSync("rm", [join(source, "fail-build")]);
    await second();
    // Rehearsed: the version named in `broken` doesn't answer. Its name is known once it is built.
    file(join(bin, "pnpm"), `#!/bin/sh\nbasename "$PWD" >"${at("broken")}"\n`, 0o755);
    const r = run("update", "--from", source);
    expect(r.out).toMatch(/doesn't answer: going back/);
    expect(r.code).toBe(1);
    expect([version("current"), version("previous")]).toEqual([now, before]);
    expect(readFileSync(note, "utf8")).toBe("first");
    expect(commands().at(-1)).toBe("systemctl start qixi.service");
  });

  it("an update that ends because its backup failed says so on the page too (review 14, 10)", async () => {
    await second();
    const was = version("current");
    await instead("gzip", "exit 1", () => void expect(run("update", "--from", source).out).toMatch(/no backup, so no update/));
    expect(version("current")).toBe(was);
    expect(JSON.parse(readFileSync(join(dir, "last.json"), "utf8"))).toMatchObject({ kind: "before", ok: false, why: "writing it failed" });
  });

  it("takes a git checkout's committed files", async () => {
    await second();
    const repo = join(tmp, "repo");
    spawnSync("cp", ["-a", source, repo]);
    const git = (...args: string[]) => spawnSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.com", "-c", "commit.gpgsign=false", ...args], { cwd: repo, encoding: "utf8" }).stdout.trim();
    git("init", "-q");
    git("add", "-A", "-f");
    git("commit", "-qm", "one");
    file(join(repo, "mine.txt"), "not committed");
    const pnpm = readFileSync(join(bin, "pnpm"), "utf8");
    file(join(bin, "pnpm"), "#!/bin/sh\n", 0o755);
    const r = run("update", "--from", repo);
    file(join(bin, "pnpm"), pnpm, 0o755);
    expect(r.out).toMatch(/changes that aren't committed/);
    expect(r.code).toBe(0);
    expect(version("current")).toMatch(new RegExp(`-${git("rev-parse", "--short=10", "HEAD")}$`));
    expect(existsSync(at("opt/qixi/current/mine.txt"))).toBe(false);
  });

  it("ended half-way, Qixi runs again and the next update clears up", async () => {
    await second();
    const now = version("current")!, stages = () => readdirSync(at("var/cache/qixi-build")).filter((d) => d !== "home");
    /** An update whose program `name` takes long, ended (a lost connection) once that program runs. */
    const ended = async (name: string) => {
      const was = existsSync(join(bin, name)) ? readFileSync(join(bin, name), "utf8") : undefined, here = join(tmp, `${name}-runs`);
      file(join(bin, name), `#!/bin/sh\n: >"${here}"\nexec sleep 3\n`, 0o755);
      commands();
      const p = spawn("bash", started("update", "--from", source), { env: environment(), stdio: "ignore" });
      const over = new Promise<void>((r) => p.on("exit", () => r()));
      for (let i = 0; i < 200 && !existsSync(here); i++) await new Promise((r) => setTimeout(r, 50));
      expect(existsSync(here), name).toBe(true);
      p.kill("SIGHUP");
      await over;
      if (was === undefined) spawnSync("rm", [join(bin, name)]);
      else file(join(bin, name), was, 0o755);
      expect(version("current")).toBe(now);
      return commands();
    };
    expect(await ended("pnpm")).toEqual([ENDS, ENDS]);
    expect(stages()).toHaveLength(1);
    await second();
    expect(await ended("du")).toEqual([ENDS, ENDS, ENDS, STOP, ...START]);
    expect(stages()).toEqual([]);
  }, 60_000);

  it("several knowledge bases: turned on, backed up apart, put back one by one, and no way back to a version that knows only one (Q0119)", async () => {
    // A test before left a build that marks its version as broken.
    file(join(bin, "pnpm"), "#!/bin/sh\n", 0o755);
    file(at("broken"), "none");
    kb(21);
    const drop = at("etc/systemd/system/qixi.service.d/several-kbs.conf"), env = () => readFileSync(at("etc/qixi/server.env"), "utf8");
    expect(run("kbs", "on").out).toMatch(/one knowledge base only: update it first/);
    expect([existsSync(drop), env().match(/^QIXI_SEVERAL/m)]).toEqual([false, null]);

    // A version that knows several. Its own words stand in.
    file(join(source, "packages/server/src/several.ts"), "");
    file(join(source, "packages/kb/src/types.ts"), "export const KB_SCHEMA_VERSION = 21;\n");
    file(join(source, "apps/qixi/src/front/kbs.ts"), "export const KBS_SCHEMA_VERSION = 1;\n");
    file(join(source, "apps/qixi/src/front/terminal.ts"), "if (process.argv[2] === 'check' && process.argv[3] === 'mmmmmmmmm2') { console.error('in use'); process.exit(1); }\nconsole.log('kbs', ...process.argv.slice(2), process.env.ZHINU_KB);");
    const update = async () => (await second(), run("update", "--from", source));
    expect(await update()).toMatchObject({ code: 0 });
    commands();
    expect(run("kbs", "on").out).toMatch(/Your account, Your knowledge bases/);
    expect(commands()).toEqual(["systemctl daemon-reload", STOP, ...START]);
    expect(readFileSync(drop, "utf8")).toMatch(/^ReadWritePaths=\/var\/lib\/qixi\/kbs$/m);
    expect(env().match(/^QIXI_SEVERAL_KBS=1$/gm)).toHaveLength(1);
    expect(statSync(at("var/lib/qixi/kbs")).mode & 0o777).toBe(0o700);
    expect(run("kbs", "on").out).toMatch(/on already/);
    expect(run("back").out).toMatch(/knows one knowledge base only/);

    // Kept somewhere else, they would be left out of a backup without a word: refused, and nothing stops for it.
    const was = env();
    file(at("etc/qixi/server.env"), `${was}QIXI_KBS_DIR=/srv/kbs\n`);
    commands();
    for (const a of [["kbs"], ["kbs", "on"], ["backup"]]) expect(run(...a).out, a.join(" ")).toMatch(/QIXI_KBS_DIR[^]*\/var\/lib\/qixi\/kbs only/);
    file(at("etc/qixi/server.env"), was);
    await second();

    // Two with work in them.
    const A = "aaaaaaaaa2", B = "bbbbbbbbb2", data = (...x: string[]) => at("var/lib/qixi", ...x), list = data("config/knowledge-bases.json");
    const write = (id: string, text: string, n = 21) => (file(data("kbs", id, "_kb/kb.json"), `{"kbSchemaVersion": ${n}}`), file(data("kbs", id, "note.md"), text), file(data("config/kbs", id, "prefs.json"), text));
    const read = (id: string) => [readFileSync(data("kbs", id, "note.md"), "utf8"), readFileSync(data("config/kbs", id, "prefs.json"), "utf8")];
    write(A, "a1");
    write(B, "b1");
    file(data("config/kbs", A, "cache/strength/big"), "big");
    file(data("config/kbs", A, "keep/cache/not-one"), "x");
    file(list, '{"schemaVersion": 1, "people": "Mei"}');
    file(note, "s1");
    expect(run("backup").code).toBe(0);
    const name = backups().filter((f) => f.startsWith("qixi-")).at(-1)!, whole = at("var/backups/qixi", name), others = at("var/backups/qixi/others", name);
    const inside = (f: string) => spawnSync("tar", ["-tzf", f], { encoding: "utf8" }).stdout;
    // An owner downloads the first: nothing in it says that there are others.
    expect(inside(whole)).toMatch(/^kb\/note\.md$/m);
    expect(inside(whole)).not.toMatch(/kbs|knowledge-bases|aaaa/);
    expect(inside(others)).toMatch(new RegExp(`kbs/${B}/note.md`));
    expect(inside(others)).toMatch(/keep\/cache\/not-one/);
    expect(inside(others)).not.toMatch(/strength|^kb\//m);
    expect(statSync(at("var/backups/qixi/others")).mode & 0o777).toBe(0o700);
    expect(existsSync(`${others}.sha256`)).toBe(true);
    expect(run("status").out).not.toMatch(/NO GOOD COPY/);

    // One of them, then the shared one alone.
    const change = () => (write(A, "a2"), write(B, "b2"), file(note, "s2"), file(list, '{"schemaVersion": 1, "people": "Mei, Tom"}'));
    const all = () => [readFileSync(note, "utf8"), ...read(A), ...read(B), readFileSync(list, "utf8").includes("Tom")];
    change();
    expect(run("restore", whole, "--only", A).out).toMatch(/who is in it hasn't changed/);
    expect(all()).toEqual(["s2", "a1", "a1", "b2", "b2", true]);
    for (const [id, why] of [["../../etc", /ten letters/], ["", /ten letters/], ["ccccccccc2", /no knowledge base/]] as const) expect(run("restore", whole, "--only", id).out, id).toMatch(why);
    await second();
    expect(run("restore", whole, "--only", "shared").code).toBe(0);
    expect(all()).toEqual(["s1", "a1", "a1", "b2", "b2", true]);
    // The copy from before a format changed has no settings: those stay.
    const single = at("var/lib/qixi/config/kbs", B, "before-format-20.tar.gz"), box = join(tmp, "single");
    file(join(box, "kbs", B, "note.md"), "b0");
    spawnSync("tar", ["-C", box, "-czf", single, `kbs/${B}`]);
    await second();
    expect(run("restore", single, "--only", B).code).toBe(0);
    expect(all()).toEqual(["s1", "a1", "a1", "b0", "b2", true]);

    // tar that fails half-way (a full disk) puts nothing back.
    const real = spawnSync("sh", ["-c", "command -v tar"], { encoding: "utf8" }).stdout.trim();
    file(join(bin, "tar"), `#!/bin/sh\ncase "$*" in *-xzf*) ${real} "$@"; exit 2 ;; esac\nexec ${real} "$@"\n`, 0o755);
    const half = run("restore", whole, "--only", A);
    unlinkSync(join(bin, "tar"));
    expect(half.out).toMatch(/no room for it: nothing has changed/);
    expect(all()).toEqual(["s1", "a1", "a1", "b0", "b2", true]);

    // Everything of that time; and a copy from elsewhere, which has the shared one only.
    change();
    await second();
    expect(run("restore", whole).out).toMatch(/people's own ones too/);
    expect(all()).toEqual(["s1", "a1", "a1", "b1", "b1", false]);
    change();
    spawnSync("cp", [whole, join(tmp, "copy.tar.gz")]);
    await second();
    expect(run("restore", join(tmp, "copy.tar.gz")).out).toMatch(/the other knowledge bases stay as they are/);
    expect(all()).toEqual(["s1", "a2", "a2", "b2", "b2", true]);
    // Its other part is damaged: said, and not put back.
    file(others, "x");
    expect(run("restore", whole).out).toMatch(/part of it is damaged/);
    expect(all()).toEqual(["s1", "a2", "a2", "b2", "b2", true]);

    // An update that changed nothing of theirs keeps their work on the way back; one that did puts all of it back.
    expect(await update()).toMatchObject({ code: 0 });
    write(A, "a3");
    file(note, "s3");
    expect(run("back").code).toBe(0);
    expect(all()).toEqual(["s3", "a3", "a3", "b2", "b2", true]);
    expect(run("back").code).toBe(0);
    write(A, "a4", 22);
    expect(run("back").out).toMatch(/changed the format of a knowledge base[^]*--with-data/);
    await second();
    expect(run("back", "--with-data").code).toBe(0);
    expect(all()).toEqual(["s1", "a2", "a2", "b2", "b2", true]);

    // Only one that nobody has is removed, and only when it is meant.
    expect(run("kbs", "delete", A).code).toBe(1);
    commands();
    expect(run("kbs", "delete", "mmmmmmmmm2", "--forever").out).toMatch(/in use[^]*nothing has changed/);
    expect(commands()).toEqual([]);
    expect(run("kbs", "delete", A, "--forever").out).toContain(`kbs delete ${A} ${data("kb")}`);
    expect(commands()).toEqual([STOP, ...START]);
    // A backup that goes takes its other part with it.
    for (const f of backups()) unlinkSync(at("var/backups/qixi", f));
    expect(run("backup").code).toBe(0);
    expect(readdirSync(at("var/backups/qixi/others")).filter((f) => f.endsWith(".tar.gz"))).toEqual(backups());
  }, 180_000);

  it("the shared one's own settings: in a backup as they always were, back among the server's for an older version, and never one of the server's files (Q0144)", async () => {
    const data = (...x: string[]) => at("var/lib/qixi/config", ...x), own = (...x: string[]) => data("kbs/shared", ...x), read = (f: string) => (existsSync(f) ? readFileSync(f, "utf8") : undefined);
    const update = async () => (await second(), run("update", "--from", source));
    // As the front leaves them, with what somebody put there who has that process: a list of people of their own.
    const apart = (text: string) => {
      spawnSync("rm", ["-rf", data("ai.json"), data(".hidden"), data("rooms")]);
      file(data("access.json"), '{"schemaVersion": 1, "people": "the real ones"}');
      file(own("ai.json"), text);
      file(own(".hidden"), text);
      file(own("rooms/general/a.jsonl"), text);
      file(own("server.json"), "a running one's token");
      file(own("access.json"), '{"schemaVersion": 1, "people": "made up"}');
      file(own("access.json.lock"), "");
      file(own("knowledge-bases.json"), "made up");
    };
    // What people said once and their reports (Q0420), with a version that moves them into the shared one's folder in between: put aside for the next that knows them.
    const settings = join(source, "apps/qixi/src/front/own-settings.ts"), aside = (f: string) => data(FOR_NEWER, f);
    file(settings, "an older one");
    expect(await update()).toMatchObject({ code: 0 });
    file(settings, 'export const FRONT_FILES = ["safety.json", "reports.json", "reports", "leaving.json"];');
    expect(await update()).toMatchObject({ code: 0 });
    file(aside("safety.json"), "from an earlier time");
    for (const f of ["safety.json", "reports.json", "reports/a-0", "leaving.json"]) file(data(f), `now ${f}`);
    expect(run("back").code).toBe(0);
    expect(["safety.json", "reports.json", "reports/a-0", "leaving.json"].map((f) => [read(aside(f)), existsSync(data(f))])).toEqual([["now safety.json", false], ["now reports.json", false], ["now reports/a-0", false], ["now leaving.json", false]]);
    expect(readdirSync(data(FOR_NEWER)).filter((f) => f.startsWith("safety.json.before-")).map((f) => read(aside(f)))).toEqual(["from an earlier time"]);
    expect(FRONT_FILES.some((f) => FOR_NEWER.startsWith(`${f}.`))).toBe(true); // which every version leaves where it is
    spawnSync("rm", ["-rf", data(FOR_NEWER), settings]);
    expect(await update()).toMatchObject({ code: 0 });

    const before = version("current")!;
    file(join(source, "apps/qixi/src/front/own-settings.ts"), "");
    expect(await update()).toMatchObject({ code: 0 });
    apart("one");
    await second();
    expect(run("backup").code).toBe(0);
    const whole = at("var/backups/qixi", backups().filter((f) => f.startsWith("qixi-")).at(-1)!), others = whole.replace("backups/qixi/", "backups/qixi/others/");
    const tar = (...a: string[]) => spawnSync("tar", a, { encoding: "utf8" }).stdout, inside = tar("-tzf", whole).split("\n");
    expect(inside).toEqual(expect.arrayContaining(["config/ai.json", "config/.hidden", "config/rooms/general/a.jsonl"]));
    expect(inside.filter((f) => /server\.json|kbs|knowledge-bases|\.lock/.test(f))).toEqual([]);
    expect(inside.filter((f) => f === "config/access.json")).toHaveLength(1);
    expect(tar("-xzOf", whole, "config/access.json")).toContain("the real ones");
    expect(tar("-tzf", others)).toContain("config/knowledge-bases.json");
    expect(tar("-tzf", others)).not.toContain("config/kbs/shared");

    // Put back: among the server's, where the front takes them from at its start; the ones from now are aside, not mixed in.
    apart("two");
    await second();
    expect(run("restore", whole).code).toBe(0);
    expect([read(data("ai.json")), read(data("rooms/general/a.jsonl")), existsSync(own()), read(data("access.json"))]).toEqual(["one", "one", false, expect.stringContaining("the real ones")]);

    // Back to a version that knows one folder: the settings of now are where it looks, the made-up lists aren't.
    apart("three");
    const back = run("back");
    expect([back.code, version("current")]).toEqual([0, before]);
    expect(back.out).toMatch(/left in .*kbs\/shared: access\.json$/m);
    expect([read(data("ai.json")), read(data(".hidden")), read(data("rooms/general/a.jsonl")), read(data("access.json"))]).toEqual(["three", "three", "three", expect.stringContaining("the real ones")]);
    expect(existsSync(own("ai.json"))).toBe(false);

    // An update from there that doesn't answer, whose front had moved them already.
    file(join(bin, "pnpm"), `#!/bin/sh\nbasename "$PWD" >"${at("broken")}"\nrm -rf "${data("ai.json")}"\nprintf four >"${own("ai.json")}"\n`, 0o755);
    const r = await update();
    file(join(bin, "pnpm"), "#!/bin/sh\n", 0o755);
    expect([r.code, version("current"), read(data("ai.json"))]).toEqual([1, before, "four"]);
  }, 120_000);

  it("a user for each knowledge base: an update brings it, a backup and a restore keep their layout, and an older version gets all back (Q0144)", async () => {
    file(join(bin, "pnpm"), "#!/bin/sh\n", 0o755);
    file(at("broken"), "none");
    const A = "aaaaaaaaa2", v = (...x: string[]) => at("var/lib/qixi", ...x), read = (f: string) => (existsSync(f) ? readFileSync(f, "utf8") : undefined);
    const env = () => readFileSync(at("etc/qixi/server.env"), "utf8"), unit = (f: string) => at("etc/systemd/system", f), update = async () => (await second(), run("update", "--from", source));
    spawnSync("rm", ["-rf", v("kbs"), v("config/kbs"), at("var/backups/qixi/others")]);
    file(v("config/knowledge-bases.json"), `{"schemaVersion": 1, "kbs": [{"id": "${A}"}]}`);
    file(v("config/access.json"), '{"schemaVersion": 1}');
    file(v("config/ai.json"), "shared keys");
    file(v("kbs", A, "_kb/kb.json"), '{\n  "kbSchemaVersion": 21\n}\n');
    file(v("kbs", A, "note.md"), "theirs");
    file(v("config/kbs", A, "ai-own-keys.json"), "a key");
    expect(run("kbs", "apart").out).toMatch(/this version of Qixi can't: update it first/);
    const older = version("current")!;
    file(join(source, "scripts/qixi-helper.sh"), readFileSync(join(REPO, "scripts/qixi-helper.sh"), "utf8"));
    commands();
    const apart = () => {
      expect([read(v("settings/shared/ai.json")), read(v("settings", A, "ai-own-keys.json")), read(v("kbs", A, "note.md")), read(v("config/ai.json")), existsSync(v("config/kbs", A))]).toEqual(["shared keys", "a key", "theirs", undefined, false]);
      for (const d of ["settings", "homes", "carry", "kbs"]) expect(statSync(v(d)).mode & 0o777, d).toBe(0o711);
      for (const d of ["settings", "homes", "kbs"]) expect(statSync(v(d, A)).mode & 0o777, d).toBe(0o700);
    };
    // The front's own files stay with it.
    const r = await update();
    expect(r.out).toMatch(/each knowledge base's process is a Linux user of its own now/);
    expect(r.code).toBe(0);
    apart();
    expect(existsSync(v("config/access.json"))).toBe(true);
    expect(env().match(/^QIXI_KB_USERS=1$/gm)).toHaveLength(1);
    expect(commands()).toEqual(expect.arrayContaining(["systemctl enable --now qixi-helper.socket"]));
    expect(readFileSync(at("users"), "utf8").trim().split("\n").sort()).toEqual([`qixi-kb-${A}`, "qixi-kb-shared"]);
    const found = readFileSync(at("run/qixi/found"), "utf8").trim().split("\n");
    expect(found.map((l) => l.replace(/ \d+ /, " N "))).toEqual(["shared N 21 -", `${A} N 21 keys`]);
    const kbUnit = readFileSync(unit("qixi-kb@.service"), "utf8"), drop = readFileSync(unit("qixi.service.d/users.conf"), "utf8");
    for (const line of ["User=qixi-kb-%i", "NoNewPrivileges=yes", "CapabilityBoundingSet=", "ProtectSystem=strict", "PartOf=qixi.service"]) expect(kbUnit.split("\n")).toContain(line);
    expect(kbUnit).toMatch(/^ExecStart=\/usr\/bin\/env QIXI_KB_ID=%i .* \/\S+ apps\/qixi\/src\/main\.ts$/m);
    expect(drop).toMatch(/^ReadWritePaths=\nReadWritePaths=(?!.*\/kbs?\b).*$/m);
    // Of /run it has the folder where it meets the front, and nothing else that listens there.
    expect(kbUnit).toMatch(/^BindReadOnlyPaths=\/run\/qixi-views\/%i:\/run\nBindPaths=\/run\/qixi\/%i\n/m);
    expect(kbUnit).not.toMatch(/^ReadWritePaths=.*\/run\//m);
    // The end of an update and status say it in one line, also what is wrong.
    const says = () => run("status").out.split("\n").filter((l) => l.includes("walls between")).join();
    expect(r.out).toMatch(/walls between knowledge bases: up/);
    expect(says()).toMatch(/: up, each one/);
    file(at("no-rule"), "");
    expect(says()).toMatch(/NOT GOOD: .*firewall's rule .* is gone/);
    unlinkSync(at("no-rule"));
    // Their sandbox is the shared one's to tell of, in its own cache; the file of before is old.
    file(at("var/cache/qixi/simulations/sandbox.txt"), "simulations run in a sandbox (old)");
    file(at("var/cache/qixi-kb/shared/simulations/sandbox.txt"), "simulations run in a sandbox (new)");
    expect(run("status").out).toMatch(/simulations run in a sandbox \(new\)/);
    // What all of them may take together, by the machine's memory, and set at each start. One's own limit stays as it was.
    expect(kbUnit).toMatch(/^Slice=qixi-kbs\.slice$/m);
    expect(kbUnit).toMatch(/^MemoryMax=60%$/m);
    expect(kbUnit).toMatch(/^EnvironmentFile=\/etc\/qixi\/server\.env\nEnvironmentFile=-\/run\/qixi\/shares\.env$/m);
    expect(read(unit("qixi-kbs.slice"))).toMatch(/^MemoryMax=80%$/m);
    expect(read(unit("qixi.service.d/users.conf"))).toMatch(/^EnvironmentFile=-\/run\/qixi\/shares\.env$/m);
    const shares = (mb: string, more = "") => {
      const was = env();
      file(at("memory-mb"), mb);
      writeFileSync(at("etc/qixi/server.env"), was + more);
      commands();
      expect(run("spread").code).toBe(0);
      writeFileSync(at("etc/qixi/server.env"), was);
      return [read(at("run/qixi/shares.env"))!.match(/\d+/g)!.map(Number), commands().find((c) => c.includes("set-property"))];
    };
    const set = (mb: number) => `systemctl set-property --runtime qixi-kbs.slice MemoryMax=${mb}M`;
    expect(shares("1000")).toEqual([[500, 1], set(500)]);
    expect(shares("2000")).toEqual([[1000, 1], set(1000)]);
    expect(shares("4000")).toEqual([[2976, 1], set(2976)]);
    expect(shares("16000")).toEqual([[12800, 2], set(12800)]);
    expect(shares("64000")).toEqual([[51200, 3], set(51200)]); // four cores: one stays free
    expect(shares("8000", "QIXI_KBS_MEMORY_MB=5000\nZHINU_LIVE_RUNS=2\n")).toEqual([[5000, 2], set(5000)]);
    expect(shares("8000", "QIXI_KBS_MEMORY_MB=lots\nZHINU_LIVE_RUNS=0\n")).toEqual([[6400, 1], set(6400)]);
    expect(run("status").out).toMatch(/memory: all knowledge bases together at most 6400 of 8000 MB, live runs in each at most 1 /);
    unlinkSync(at("memory-mb"));
    // Switched off in the settings while they are up: Qixi says why it doesn't start, and one command does it.
    writeFileSync(at("etc/qixi/server.env"), env().replace(/^QIXI_KB_USERS=1$/m, "QIXI_KB_USERS=0"));
    const zero = run("spread");
    expect([zero.code, /kbs apart off/.test(zero.out), /half there/.test(says())]).toEqual([1, true, true]);
    expect(run("kbs", "apart", "off").code).toBe(0);
    expect([read(v("config/kbs/shared/ai.json")), existsSync(unit("qixi-kb@.service")), existsSync(unit("qixi.service.d/users.conf")), env().match(/^QIXI_KB_USERS=.*$/gm)]).toEqual(["shared keys", false, false, ["QIXI_KB_USERS=0"]]);
    expect(says()).toMatch(/switched off/);
    // It stays off until somebody asks; without nftables that says why, and nothing changes.
    file(at("no-nft"), "");
    const without = run("kbs", "apart");
    expect([without.code, /nftables is missing[^\n]*Nothing has changed/.test(without.out), /switched off/.test(says())]).toEqual([1, true, true]);
    unlinkSync(at("no-nft"));
    expect(run("kbs", "apart").code).toBe(0);
    apart();
    // Walls that are up stay up without nftables too: asking again takes nothing away.
    file(at("no-nft"), "");
    expect([run("kbs", "apart").code, env().match(/^QIXI_KB_USERS=.*$/gm), existsSync(unit("qixi-kb@.service"))]).toEqual([1, ["QIXI_KB_USERS=1"], true]);
    unlinkSync(at("no-nft"));
    // The line is gone and the walls are there: a backup doesn't take them down, and the next start has the line again.
    writeFileSync(at("etc/qixi/server.env"), env().replace(/^QIXI_KB_USERS=1\n/m, ""));
    const night = run("backup", "--nightly");
    expect([night.code, /the line is back/.test(night.out), env().match(/^QIXI_KB_USERS=.*$/gm), existsSync(unit("qixi-kb@.service"))]).toEqual([0, true, ["QIXI_KB_USERS=1"], true]);
    expect(says()).toMatch(/: up, each one/);
    apart();
    // Really half there: whoever isn't asked about walls changes nothing about them.
    const kept = read(unit("qixi-helper@.service"))!;
    writeFileSync(at("etc/qixi/server.env"), env().replace(/^QIXI_KB_USERS=1\n/m, ""));
    unlinkSync(unit("qixi-helper@.service"));
    const half = [run("spread"), await update()];
    expect(half.map((r) => [r.code, /kbs apart off/.test(r.out)])).toEqual([[1, true], [1, true]]);
    run("backup");
    expect([existsSync(unit("qixi-kb@.service")), existsSync(unit("qixi.service.d/users.conf"))]).toEqual([true, true]);
    file(unit("qixi-helper@.service"), kept);
    expect(run("kbs", "apart").code).toBe(0);
    apart();
    // Again: nothing changes. Also after a crash of Qixi's no process of theirs runs while owners change.
    commands();
    expect(run("spread").code).toBe(0);
    const first = commands();
    // Nobody of theirs runs, wherever: before the lock is asked for, and again once it is held.
    const quiet = first.map((c, i) => (c === `loginctl disable-linger qixi-kb-${A}` ? i : -1)).filter((i) => i >= 0);
    expect(quiet).toHaveLength(2);
    expect(quiet[0]!).toBeLessThan(first.indexOf("systemctl stop qixi-helper@*.service qixi-kb@*.service"));
    // One that doesn't end: nothing changes hands, and Qixi isn't started over it.
    file(at("left"), "4711");
    file(v("config/kbs", A, "ai-own-keys.json"), "a key");
    const held0 = run("spread");
    expect([held0.code, /4711.*nothing is changed while they run/.test(held0.out), existsSync(v("config/kbs", A))]).toEqual([1, true, true]);
    unlinkSync(at("left"));
    spawnSync("rm", ["-rf", v("config/kbs", A)]);
    // Who may open a file can hold its lock.
    for (const f of [".lock", ".folders"]) chmodSync(at("opt/qixi", f), 0o644);
    expect(run("backup").code).toBe(0);
    for (const f of [".lock", ".folders"]) expect(statSync(at("opt/qixi", f)).mode & 0o777, f).toBe(0o600);
    apart();
    expect(run("kbs", "apart").out).toMatch(/already/);
    apart();
    // One that was cut off halfway is put right: the units without the setting, the setting without a unit.
    writeFileSync(at("etc/qixi/server.env"), env().replace(/^QIXI_KB_USERS=1\n/m, ""));
    expect(run("kbs", "apart").code).toBe(0);
    expect(env()).toMatch(/^QIXI_KB_USERS=1$/m);
    unlinkSync(unit("qixi.service.d/users.conf"));
    expect(run("kbs", "apart").code).toBe(0);
    expect(existsSync(unit("qixi.service.d/users.conf"))).toBe(true);
    // Units that would let its processes do anything aren't written: all is as it was before, and says so.
    const whole0 = readFileSync(unit("qixi.service"), "utf8");
    writeFileSync(at("etc/qixi/server.env"), env().replace(/^QIXI_KB_USERS=1\n/m, ""));
    writeFileSync(unit("qixi.service"), whole0.replace(/^ProtectHome=.*\n/m, ""));
    const no = run("kbs", "apart");
    expect([no.code, /QIXI_KB_USERS/.test(env()), existsSync(unit("qixi-kb@.service")), read(v("config/kbs/shared/ai.json"))]).toEqual([1, false, false, "shared keys"]);
    writeFileSync(unit("qixi.service"), whole0);
    expect(run("kbs", "apart").code).toBe(0);
    apart();
    // Whoever starts Qixi while folders change hands waits.
    const held = spawn("flock", [at("opt/qixi/.folders"), "sleep", "2"], { stdio: "ignore" });
    await new Promise((go) => setTimeout(go, 500));
    const since = Date.now();
    expect(run("spread").code).toBe(0);
    expect(Date.now() - since).toBeGreaterThan(1000);
    if (held.exitCode === null) await new Promise((ok) => held.once("exit", ok));

    // A file of nothing but holes: long, and nearly nothing on the disk. It neither fills the server's account of it nor holds the backup up.
    spawnSync("truncate", ["-s", "6G", v("kbs", A, "hole")]);
    // And folders so deep that no path leads into them: tar would pack them and then unpack nothing whole.
    spawnSync("python3", ["-c", "import os\nfor i in range(60):\n  os.mkdir('d' * 100); os.chdir('d' * 100)\nopen('f', 'w').write('x')"], { cwd: v("kbs", A) });
    expect(run("spread").code).toBe(0);
    expect(Number(new RegExp(`^${A} (\\d+) `, "m").exec(readFileSync(at("run/qixi/found"), "utf8"))![1])).toBeLessThan(10_000_000);
    commands();
    await second();
    const b = run("backup");
    expect([b.code, /kbs\/aaaaaaaaa2 has files that are mostly holes/.test(b.out)]).toEqual([0, true]);
    // No process of theirs may be left when folders change hands.
    const did = commands();
    expect(did.indexOf("systemctl stop qixi-helper.socket qixi-helper@*.service qixi-kb@*.service")).toBe(did.indexOf("systemctl stop qixi.service") + 1);
    apart();
    const deep = readdirSync(v()).filter((f) => f.endsWith("-too-deep"));
    expect([deep.length, readdirSync(v(deep[0]!)).length]).toEqual([1, 1]);
    await second();
    expect(run("restore", at("var/backups/qixi", backups().filter((f) => f.startsWith("qixi-")).at(-1)!), "--only", A).code).toBe(0);
    expect(statSync(v("kbs", A, "hole")).size).toBe(6 * 1024 ** 3);
    apart();
    unlinkSync(v("kbs", A, "hole"));

    // Also when Qixi was off; then it stays off.
    file(at("off"), "");
    await second();
    commands(); // of the restore
    expect(run("backup").code).toBe(0);
    const off = commands();
    expect([off.some((c) => /stop .*qixi-kb@/.test(c)), off.some((c) => /start qixi\.service/.test(c))]).toEqual([true, false]);
    unlinkSync(at("off"));
    expect(run("spread").code).toBe(0);
    apart();

    await second();
    expect(run("backup").code).toBe(0);
    apart();
    const whole = at("var/backups/qixi", backups().filter((f) => f.startsWith("qixi-")).at(-1)!), others = whole.replace("backups/qixi/", "backups/qixi/others/");
    const inside = (f: string) => spawnSync("tar", ["-tzf", f], { encoding: "utf8" }).stdout.split("\n");
    expect(inside(whole)).toEqual(expect.arrayContaining(["config/ai.json", "config/access.json", "kb/_kb/kb.json"]));
    expect(inside(others)).toEqual(expect.arrayContaining([`kbs/${A}/note.md`, `config/kbs/${A}/ai-own-keys.json`]));
    file(v("settings/shared/ai.json"), "changed");
    file(v("kbs", A, "note.md"), "changed");
    await second();
    expect(run("restore", whole).code).toBe(0);
    apart();
    file(v("kbs", A, "note.md"), "changed");
    await second();
    expect(run("restore", whole, "--only", A).code).toBe(0);
    apart();

    // What nobody expects is kept, and a link is followed nowhere.
    file(v("config/kbs", A, "ai-own-keys.json"), "a key");
    expect(run("spread").out).toMatch(/what was in .*settings\/aaaaaaaaa2 is in /);
    apart();
    symlinkSync(at("opt"), v("kbs/bbbbbbbbb2"));
    expect(run("spread").code).toBe(0);
    expect(readFileSync(at("users"), "utf8")).not.toContain("bbbbbbbbb2");
    unlinkSync(v("kbs/bbbbbbbbb2"));

    // One that is gone for good: its user too.
    spawnSync("rm", ["-rf", v("kbs", A), v("settings", A)]);
    expect(run("spread").code).toBe(0);
    expect(readFileSync(at("users"), "utf8").trim()).toBe("qixi-kb-shared");
    expect(existsSync(v("homes", A))).toBe(false);
    await second();
    expect(run("restore", whole).code).toBe(0);
    apart();

    // The version before has one user: all is where it looks, and its units are as they were.
    const back = run("back");
    expect([back.code, version("current")]).toEqual([0, older]);
    expect([read(v("config/ai.json")), read(v("config/kbs", A, "ai-own-keys.json")), read(v("kbs", A, "note.md")), existsSync(v("settings"))]).toEqual(["shared keys", "a key", "theirs", false]);
    expect([existsSync(unit("qixi-kb@.service")), existsSync(unit("qixi.service.d/users.conf")), /QIXI_KB_USERS/.test(env())]).toEqual([false, false, false]);

    // And forward again.
    const again = await update();
    expect(again.code).toBe(0);
    apart();

    // Cut off (the power, kill -9) where neither the setting nor the files say all: `back` leaves nothing that the older version can't start with.
    const users = unit("qixi.service.d/users.conf"), walled = env();
    for (const cut of ["the units are there, the setting not yet", "the setting is there, the units half gone"]) {
      if (cut.startsWith("the units")) writeFileSync(at("etc/qixi/server.env"), walled.replace(/^QIXI_KB_USERS=1\n/m, ""));
      else { unlinkSync(users); unlinkSync(unit("qixi-kb@.service")); }
      const r = run("back");
      expect([r.code, version("current"), existsSync(users), existsSync(unit("qixi-helper.socket")), existsSync(at("etc/qixi/walls.nft")), /QIXI_KB_USERS/.test(env())], cut).toEqual([0, older, false, false, false, false]);
      expect([read(v("config/ai.json")), read(v("config/kbs", A, "ai-own-keys.json"))], cut).toEqual(["shared keys", "a key"]);
      expect((await update()).code, cut).toBe(0);
      apart();
    }
    // With one knowledge base there are none, and that is said.
    expect(run("back").code).toBe(0);
    writeFileSync(at("etc/qixi/server.env"), env().replace(/^QIXI_SEVERAL_KBS=1\n/m, ""));
    expect(run("status").out).toMatch(/walls between knowledge bases: none, there is one knowledge base here/);
    writeFileSync(at("etc/qixi/server.env"), `${env()}QIXI_SEVERAL_KBS=1\n`);
    expect((await update()).code).toBe(0);

    // Back to one knowledge base: with others there, only with a backup from before them, and what was made since goes aside.
    const several = () => /^QIXI_SEVERAL_KBS=1$/m.test(env()), newest = () => readdirSync(at("var/backups/qixi")).filter((f) => /^qixi-.*gz$/.test(f)).sort().at(-1)!;
    file(v("config/knowledge-bases.json"), '{"schemaVersion": 1, "kbs": []}');
    file(v("config/access.json"), '{"schemaVersion": 1, "people": "of then"}');
    await second();
    expect(run("backup").code).toBe(0);
    const then = newest();
    expect([/a backup from before them/.test(run("kbs", "off").out), /from when there were several/.test(run("kbs", "off", at("var/backups/qixi", then)).out), several()]).toEqual([true, true, true]);
    for (const f of [then, `${then}.sha256`]) unlinkSync(at("var/backups/qixi/others", f)); // as one from before has it
    file(v("config/access.json"), '{"schemaVersion": 1, "people": "of now"}');
    const gone = run("kbs", "off", at("var/backups/qixi", then));
    expect([gone.code, several(), /^QIXI_KB_USERS=1$/m.test(env()), existsSync(v("kbs")), existsSync(v("config/knowledge-bases.json")), existsSync(unit("qixi-kb@.service")), existsSync(unit("qixi.service.d/several-kbs.conf"))], gone.out).toEqual([0, false, false, false, false, false, false]);
    expect([read(v("config/ai.json")), read(v("config/access.json"))]).toEqual(["shared keys", '{"schemaVersion": 1, "people": "of then"}']);
    const aside = /everybody's own knowledge bases too, is in (\S+)/.exec(gone.out)![1]!;
    expect([read(join(aside, "kbs", A, "note.md")), existsSync(join(aside, "config/knowledge-bases.json"))]).toEqual(["theirs", true]);

    // On again: without nftables nothing changes; with it, with walls, or not at all. And off again as long as nobody made one.
    file(at("no-nft"), "");
    const refused = run("kbs", "on");
    expect([refused.code, /Nothing has changed/.test(refused.out), several()]).toEqual([1, true, false]);
    unlinkSync(at("no-nft"));
    const again2 = run("kbs", "on");
    expect([again2.code, several(), /walls between knowledge bases: up/.test(again2.out), read(v("settings/shared/ai.json"))], again2.out).toEqual([0, true, true, "shared keys"]);
    asked(); // with one, nobody deletes their account themselves (Q0400): who had asked keeps it
    expect([run("kbs", "off").code, several(), read(v("config/ai.json")), existsSync(unit("qixi-kb@.service"))]).toEqual([0, false, "shared keys", false]);
    expect([existsSync(leaving), JSON.parse(readFileSync(`${leaving}-not-done`, "utf8")).leaving.length]).toEqual([false, 3]);
    expect(run("kbs", "on").code).toBe(0); // the tests below read its units
  }, 240_000);

  it.skipIf(spawnSync("unshare", ["-rn", "nft", "list", "ruleset"]).status !== 0)("a knowledge base's user reaches the name server's port on this machine and no other (Q0144)", () => {
    const text = /whole_file "\$ETC\/walls\.nft" <<'END'[^\n]*\n([^]*?)\nEND\n/.exec(readFileSync(SCRIPT, "utf8"))![1]!;
    file(at("walls-check.nft"), text);
    const r = spawnSync("unshare", ["-rn", "sh", "-ec", `ip link set lo up; ip address add 203.0.113.7/32 dev lo; nft -f walls-check.nft
      python3 - <<'P'
import socket, subprocess
s = socket.socket(); s.bind(("0.0.0.0", 8022)); s.listen()
u = socket.socket(socket.AF_INET, socket.SOCK_DGRAM); u.bind(("127.0.0.53", 53)); u.settimeout(1)
def tcp(a):
    try: socket.create_connection((a, 8022), 1); return "in"
    except OSError: return "no"
def udp(port):
    c = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
    try: c.sendto(b"x", ("127.0.0.53", port)); return "sent"
    except OSError: return "no"
all = lambda: print(*[tcp(a) for a in ("127.0.0.1", "127.0.0.53", "203.0.113.7")], udp(53), udp(54))
all()
for _ in range(2): subprocess.run("nft -f walls-check.nft; nft add element inet qixi_walls users '{ 0 }'", shell=True, check=True)
all()
P`], { cwd: root, encoding: "utf8" });
    unlinkSync(at("walls-check.nft"));
    expect(r.stdout, r.stderr).toBe("in in in sent sent\nno no no sent no\n");
  });

  it("the script and the front name the same files as the server's own (Q0144)", () => {
    const listed = /^FRONT_FILES=\((.*)\)$/m.exec(readFileSync(SCRIPT, "utf8"))![1]!.split(" ");
    expect(listed).toEqual([...FRONT_FILES]);
  });

  it("no secret is in the script or in what it writes, and nothing it wrote is outside its folder", () => {
    for (const f of [SCRIPT, at("etc/qixi/server.env"), at("etc/systemd/system/qixi.service")]) expect(readFileSync(f, "utf8"), f).not.toMatch(/(password|passwd|secret|token|api_?key)\s*=/i);
    expect(readdirSync(root).sort()).toEqual(["bad.tar.gz", "broken", "commands.log", "etc", "opt", "pnpm.log", "run", "users", "usr", "var"]);
  });

  it.skipIf(spawnSync("systemd-analyze", ["--version"]).status !== 0)("systemd reads the units", () => {
    // Its own check wants the program to be there: /bin/true stands in.
    const units = at("units-check");
    mkdirSync(units, { recursive: true });
    for (const f of ["qixi.service", "qixi-backup.service", "qixi-backup.timer", "qixi-kb@.service", "qixi-helper@.service", "qixi-helper.socket"]) file(join(units, f), readFileSync(at("etc/systemd/system", f), "utf8").replace(/^ExecStart=\S+/m, "ExecStart=/bin/true"));
    const r = spawnSync("systemd-analyze", ["verify", ...readdirSync(units).map((f) => join(units, f))], { encoding: "utf8" });
    expect((r.stderr + r.stdout).split("\n").filter((l) => l.includes("qixi"))).toEqual([]);
  });
});
