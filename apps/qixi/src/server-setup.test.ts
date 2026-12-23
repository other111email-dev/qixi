/**
 * scripts/server-setup.sh (Q0059) rehearsed in a throwaway folder (--rehearse): nothing outside it is written, nothing
 * of the system is run. The "source" is a stand-in whose build is a stand-in `pnpm`; its data files are Qixi's own.
 */
import { spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, readlinkSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import { beforeAll, describe, expect, it } from "vitest";
import { REPO } from "./qixi-server.ts";

const SCRIPT = join(REPO, "scripts/server-setup.sh");
const tmp = mkdtempSync(join(tmpdir(), "qixi-setup-"));
const root = join(tmp, "root"), source = join(tmp, "source"), bin = join(tmp, "bin");
const at = (...p: string[]) => join(root, ...p);
const file = (path: string, text: string, mode?: number) => {
  mkdirSync(join(path, ".."), { recursive: true });
  writeFileSync(path, text, mode ? { mode } : {});
};
const run = (...args: string[]) => {
  const r = spawnSync("bash", [SCRIPT, "--rehearse", root, ...args], { encoding: "utf8", env: { ...process.env, SUDO_USER: "mei", PATH: `${bin}${delimiter}${process.env.PATH}` } });
  return { code: r.status, out: r.stdout + r.stderr };
};
const commands = () => {
  const c = existsSync(at("commands.log")) ? readFileSync(at("commands.log"), "utf8").split("\n").filter(Boolean) : [];
  writeFileSync(at("commands.log"), "");
  return c;
};
const version = (name: "current" | "previous") => (existsSync(at("opt/qixi", name)) ? readlinkSync(at("opt/qixi", name)).split("/").pop() : undefined);
const kbFile = at("var/lib/qixi/kb/_kb/kb.json"), note = at("var/lib/qixi/kb/note.md");
const kb = (n: number) => file(kbFile, `{\n  "kbSchemaVersion": ${n}\n}\n`);
const backups = () => (existsSync(at("var/backups/qixi")) ? readdirSync(at("var/backups/qixi")).sort() : []);
/** Versions are named by the second. */
const second = () => new Promise((r) => setTimeout(r, 1100));

describe.skipIf(process.platform !== "linux")("the server's setup script, rehearsed", () => {
  beforeAll(() => {
    file(join(source, "apps/qixi/src/main.ts"), "");
    file(join(source, "apps/qixi/src/build-node.ts"), "");
    file(join(source, "packages/cli/src/main.ts"), "console.log(JSON.stringify({ args: process.argv.slice(2), config: process.env.ZHINU_CONFIG_DIR }));");
    file(join(source, "node_modules/left/out.js"), "");
    file(join(bin, "pnpm"), '#!/bin/sh\necho "$PWD: $*" >>"$HOME/../../../../pnpm.log"\n[ ! -e fail-build ]\n');
    chmodSync(join(bin, "pnpm"), 0o755);
    mkdirSync(root, { recursive: true });
  });

  it("refuses an address or a time that isn't one, and commands before it is installed", () => {
    for (const url of ["", "http://q.example", "https://q.example/x", "https://q.example\nX=1", "https://$(id)"]) expect(run("install", "--url", url, "--from", source).code, url).toBe(1);
    expect(run("install", "--url", "https://q.example", "--backup-at", "25:00", "--from", source).out).toMatch(/a time like/);
    expect(run("update", "--from", source).out).toMatch(/isn't installed/);
    expect(existsSync(at("opt/qixi/current"))).toBe(false);
  });

  it("installs: a built version, settings, units that systemd accepts, start on boot and a nightly backup", () => {
    const r = run("install", "--url", "https://q.example/", "--from", source, "--port", "6032");
    expect(r.out).toContain("sudo qixi-server invite <your name> --as owner");
    expect(r.code).toBe(0);
    const v = at("opt/qixi/current/");
    expect(existsSync(join(v, "node_modules/left"))).toBe(false);
    expect(statSync(join(v, "apps/qixi/src/main.ts")).mode & 0o022).toBe(0);
    expect(readFileSync(at("pnpm.log"), "utf8")).toMatch(/install --frozen-lockfile\n.*build:pages/);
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

  it("the settings it writes are ones the server starts with", async () => {
    const { serverMode } = await import("@zhinu/server/server-mode");
    const env = Object.fromEntries(readFileSync(at("etc/qixi/server.env"), "utf8").split("\n").filter((l) => /^[A-Z]/.test(l)).map((l) => l.split(/=(.*)/).slice(0, 2)));
    for (const k of ["ZHINU_KB", "ZHINU_CONFIG_DIR"]) env[k] = at(env[k]);
    expect(serverMode(env, { program: at("opt/qixi/current"), uid: 1000 })).toMatchObject({ origin: "https://q.example" });
    // The limits it shows as Qixi's own are.
    const shown = readFileSync(at("etc/qixi/server.env"), "utf8").replace(/^#(QIXI_LIMIT_\w+=\d+)$/gm, "$1").match(/^QIXI_LIMIT_\w+=\d+$/gm)!;
    expect(shown).toHaveLength(3);
    expect(serverMode({ ...env, ...Object.fromEntries(shown.map((l) => l.split("="))) }, { uid: 1000 })!.limits).toEqual(serverMode(env, { uid: 1000 })!.limits);
  });

  it("a link for a person is made by Qixi's own user, for the public address", () => {
    const r = run("invite", "Ben K", "--as", "owner");
    expect(JSON.parse(r.out)).toEqual({ args: ["people", "invite", "Ben K", "--as", "owner", "--url", "https://q.example", "--actor", "mei"], config: at("var/lib/qixi/config") });
  });

  it("backs up with Qixi stopped, starts it again also when that fails, and keeps eight nights", () => {
    kb(21);
    file(note, "first");
    file(at("var/lib/qixi/config/access.json"), '{"schemaVersion": 1}');
    file(at("var/lib/qixi/config/server.json"), "token");
    commands();
    for (let i = 1; i <= 9; i++) file(at(`var/backups/qixi/nightly-2026010${i}-033000.tar.gz`), "old");
    expect(run("backup", "--nightly").code).toBe(0);
    expect(commands()).toEqual(["systemctl stop qixi.service", "systemctl start qixi.service"]);
    const left = backups();
    expect(left).toHaveLength(8);
    expect(left).not.toContain("nightly-20260102-033000.tar.gz");
    const made = at("var/backups/qixi", left.at(-1)!);
    expect(statSync(made).mode & 0o777).toBe(0o600);
    const list = spawnSync("tar", ["-tzf", made], { encoding: "utf8" }).stdout;
    expect(list).toContain("kb/note.md");
    expect(list).toContain("config/access.json");
    expect(list).not.toContain("server.json");
    // A folder in the way of the archive.
    file(join(bin, "gzip"), "#!/bin/sh\nexit 1\n", 0o755);
    expect(run("backup").code).toBe(1);
    file(join(bin, "gzip"), '#!/bin/sh\nPATH=${PATH#*:}\nexec gzip "$@"\n', 0o755);
    expect(commands().at(-1)).toBe("systemctl start qixi.service");
    expect(backups()).toEqual(left);
  });

  it("restores a backup and keeps what was there", () => {
    file(note, "second");
    const r = run("restore", at("var/backups/qixi", backups().at(-1)!));
    expect(r.out).toMatch(/is back/);
    expect(readFileSync(note, "utf8")).toBe("first");
    const aside = readdirSync(at("var/lib/qixi")).filter((d) => d.startsWith("replaced-"));
    expect(readFileSync(at("var/lib/qixi", aside[0]!, "kb/note.md"), "utf8")).toBe("second");
    file(at("bad.tar.gz"), "no");
    expect(run("restore", at("bad.tar.gz")).out).toMatch(/damaged/);
    expect(readFileSync(note, "utf8")).toBe("first");
  });

  it("updates, goes back, and says when that needs the data from before", async () => {
    const one = version("current")!;
    await second();
    commands();
    expect(run("update", "--from", source).out).toMatch(/runs\. If something is wrong/);
    expect(commands()).toEqual(["systemctl stop qixi.service", "systemctl start qixi.service"]);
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
    expect(run("back", "--with-data").code).toBe(0);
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
    expect(commands()).toEqual([]);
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

  it("no secret is in the script or in what it writes, and nothing it wrote is outside its folder", () => {
    for (const f of [SCRIPT, at("etc/qixi/server.env"), at("etc/systemd/system/qixi.service")]) expect(readFileSync(f, "utf8"), f).not.toMatch(/(password|passwd|secret|token|api_?key)\s*=/i);
    expect(readdirSync(root).sort()).toEqual(["bad.tar.gz", "broken", "commands.log", "etc", "opt", "pnpm.log", "usr", "var"]);
  });

  it.skipIf(spawnSync("systemd-analyze", ["--version"]).status !== 0)("systemd reads the units", () => {
    // Its own check wants the program to be there: /bin/true stands in.
    const units = at("units-check");
    mkdirSync(units, { recursive: true });
    for (const f of ["qixi.service", "qixi-backup.service", "qixi-backup.timer"]) file(join(units, f), readFileSync(at("etc/systemd/system", f), "utf8").replace(/^ExecStart=\S+/m, "ExecStart=/bin/true"));
    const r = spawnSync("systemd-analyze", ["verify", ...readdirSync(units).map((f) => join(units, f))], { encoding: "utf8" });
    expect((r.stderr + r.stdout).split("\n").filter((l) => l.includes("qixi"))).toEqual([]);
  });
});
