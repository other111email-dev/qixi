/** scripts/qixi-helper.sh (Q0144), the one program that root runs for a server that is up: rehearsed in a throwaway folder. */
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, it } from "vitest";
import { REPO } from "./built-files.ts";

const A = "aaaaaaaaa2";
let top = "";
const at = (...p: string[]) => join(top, ...p);
beforeEach(() => {
  top = mkdtempSync(join(tmpdir(), "qixi-helper-"));
  for (const d of ["var/lib/qixi/kbs", "var/lib/qixi/settings", "var/lib/qixi/homes", "var/lib/qixi/carry", "var/cache/qixi-kb", "run/qixi"]) mkdirSync(at(d), { recursive: true });
});
afterEach(() => rmSync(top, { recursive: true, force: true }));
const say = (line: string, args = ["--rehearse", top]) => spawnSync(join(REPO, "scripts/qixi-helper.sh"), args, { input: line, encoding: "utf8" }).stdout.trim();
const did = () => { const f = at("commands.log"), t = existsSync(f) ? readFileSync(f, "utf8").trim().split("\n") : []; rmSync(f, { force: true }); return t; };

it("makes a user and folders that only that user opens, once", () => {
  expect(say(`make ${A}\n`)).toBe("ok");
  const all = did();
  expect(all[0]).toBe(`useradd --system --user-group --home-dir /var/lib/qixi/homes/${A} --no-create-home --shell /usr/sbin/nologin qixi-kb-${A}`);
  expect(all.slice(1)).toEqual([...["var/lib/qixi/kbs", "var/lib/qixi/settings", "var/lib/qixi/homes", "var/cache/qixi-kb"].map((d) => `chown -h -- qixi-kb-${A}:qixi-kb-${A} ${at(d, A)}`), `chown -h -- qixi-kb-${A}:qixi ${at("var/lib/qixi/carry", A)}`]);
  for (const d of ["kbs", "settings", "homes"]) expect(statSync(at("var/lib/qixi", d, A)).mode & 0o7777).toBe(0o700);
  expect(statSync(at("var/lib/qixi/carry", A)).mode & 0o7777).toBe(0o2770);
  writeFileSync(at("var/lib/qixi/kbs", A, "work"), "x");
  expect(say(`make ${A}\n`)).toBe("ok");
  expect(did().some((c) => /useradd/.test(c))).toBe(false);
  expect(readFileSync(at("var/lib/qixi/kbs", A, "work"), "utf8")).toBe("x");
  expect(say("make shared\n")).toBe("ok");
  expect(existsSync(at("var/lib/qixi/kb"))).toBe(true);
});

it("starts and stops one that it made, and nothing else", () => {
  expect(say(`start ${A}\n`)).toMatch(/^no it has no user/);
  expect(did()).toEqual([]);
  say(`make ${A}\n`), did();
  expect(say(`start ${A}\n`)).toBe("ok");
  expect(did()).toEqual([`chown -h -- qixi-kb-${A}:qixi ${at("run/qixi", A)}`, `systemctl start --job-mode=fail qixi-kb@${A}.service`]);
  expect(statSync(at("run/qixi", A)).mode & 0o7777).toBe(0o2750);
  // What its process sees instead of /run is there before its unit starts.
  expect([statSync(at("run/qixi-views")).mode & 0o7777, statSync(at("run/qixi-views", A)).mode & 0o7777]).toEqual([0o700, 0o755]);
  expect(say(`stop ${A}\n`)).toBe("ok");
  expect(did()).toEqual([`systemctl stop --no-block qixi-kb@${A}.service`]);
});

it("knows five words and an id, and nothing that looks like a path, a command or another user", () => {
  for (const l of ["", "\n", "make", "make \n", `make  ${A}\n`, ` make ${A}\n`, `make ${A} \n`, `make ${A}; id\n`, "make ../../etc/x\n", "make aaaaaaaaa\n", "make aaaaaaaaaaa\n", "make AAAAAAAAAA\n", "make $(id)aaaa\n", "make äaaaaaaaaa\n", "start caddy.serv\n", "start *\n", "make -aaaaaaaaa\n", `delete ${A}\n`, `make ${A}\r\n`, `make\t${A}\n`, `${"make ".repeat(5000)}\n`, `make\0${A}\n`.replace("make\0", "ma\0ke x")])
    expect(say(l), JSON.stringify(l.slice(0, 30))).toMatch(/^no /);
  expect(did()).toEqual([]);
  expect(say(`make ${A}\nmake bbbbbbbbb2\n`)).toBe("ok"); // one line, then it is over
  expect(existsSync(at("var/lib/qixi/kbs/bbbbbbbbb2"))).toBe(false);
  expect(say(`make ${A}\n`, ["--rehearse", top, "--root", "/"])).toMatch(/^no /);
  expect(say(`make ${A}\n`, ["make", A])).toMatch(/^no /);
});

it("goes through no link, whatever lies where a folder should be", () => {
  mkdirSync(at("elsewhere"));
  for (const d of ["kbs", "settings", "homes", "carry"]) {
    const p = at("var/lib/qixi", d, A);
    rmSync(p, { recursive: true, force: true });
    symlinkSync(at("elsewhere"), p);
    expect(say(`make ${A}\n`), d).toMatch(/isn't a folder$/);
    rmSync(p);
  }
  expect(did().join("\n")).not.toContain("elsewhere");
  say(`make ${A}\n`), did();
  symlinkSync(at("elsewhere"), at("run/qixi", A));
  expect(say(`start ${A}\n`)).toMatch(/isn't a folder$/);
  expect(did()).toEqual([]);
  rmSync(at("var/lib/qixi/settings"), { recursive: true });
  symlinkSync(at("elsewhere"), at("var/lib/qixi/settings"));
  expect(say(`make ${A}\n`)).toMatch(/isn't a folder of root's$/);
});

it("removes a user only when nothing of theirs is left, since the next one may get the same number", () => {
  say(`make ${A}\n`), did();
  // Its own process emptied them (Q0400); root takes away empty folders, and never what is in one.
  mkdirSync(at("elsewhere"), { recursive: true });
  for (const d of ["kbs", "settings", "homes"]) {
    const p = at("var/lib/qixi", d, A), file = join(p, "x");
    writeFileSync(file, "theirs");
    expect(say(`remove ${A}\n`), d).toMatch(/still on the disk/);
    expect(readFileSync(file, "utf8")).toBe("theirs");
    rmSync(p, { recursive: true });
    symlinkSync(at("elsewhere"), p);
    expect(say(`remove ${A}\n`), d).toMatch(/still on the disk/);
    rmSync(p);
    expect(did()).not.toContain(`userdel qixi-kb-${A}`);
    say(`make ${A}\n`), did();
  }
  expect(existsSync(at("elsewhere"))).toBe(true);
  expect(say(`remove ${A}\n`)).toBe("ok");
  expect(did()).toEqual([`systemctl stop qixi-kb@${A}.service`, `userdel qixi-kb-${A}`]);
  for (const d of ["kbs", "settings", "homes"]) expect(existsSync(at("var/lib/qixi", d, A)), d).toBe(false);
  expect(existsSync(at("var/lib/qixi/carry", A))).toBe(false);
  expect(say("remove shared\n")).toBe("no the shared one stays");
});
