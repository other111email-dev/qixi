/**
 * scripts/menu-entry.sh (batch 51 item 1, Q0097): one "Qixi" in the menu for a source checkout. In a throwaway home and
 * a stand-in checkout; never the real ~/.local/share/applications.
 */
import { spawnSync } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { desktopEntry } from "../../setup/src/core/install.ts";
import { REPO } from "./qixi-server.ts";

const checkout = (dir: string) => {
  mkdirSync(join(dir, "scripts"), { recursive: true });
  mkdirSync(join(dir, ".git"));
  for (const f of ["menu-entry.sh", "qixi-server.sh", "zhinu-desktop.sh", "niulang-desktop.sh"]) copyFileSync(join(REPO, "scripts", f), join(dir, "scripts", f));
  return dir;
};
function setup(name = "qixi-src") {
  const home = realpathSync(mkdtempSync(join(tmpdir(), "qixi-menu-")));
  const repo = checkout(join(home, name));
  const apps = join(home, ".local/share/applications"), backup = join(home, "Desktop/Qixi_backup");
  mkdirSync(apps, { recursive: true });
  const run = (...args: string[]) => runIn(repo, ...args);
  const runIn = (from: string, ...args: string[]) => {
    const r = spawnSync("bash", [join(from, "scripts/menu-entry.sh"), ...args], { env: { PATH: process.env.PATH ?? "", HOME: home, LANG: "C.UTF-8" }, encoding: "utf8" });
    return { code: r.status, out: r.stdout + r.stderr };
  };
  const read = (f = "qixi-source.desktop") => readFileSync(join(apps, f), "utf8");
  return { home, repo, apps, backup, run, runIn, read };
}
const old = (app: string, repo: string) => `[Desktop Entry]\nName=${app}\nExec=${repo}/scripts/${app}-desktop.sh\n\n[Desktop Action stop]\nExec=${repo}/scripts/${app}-desktop.sh stop\n`;

describe.skipIf(process.platform !== "linux")("scripts/menu-entry.sh", () => {
  it("nothing there: one entry, found by both apps' names; a second run changes nothing", () => {
    const s = setup();
    expect(s.run()).toMatchObject({ code: 0 });
    expect(readdirSync(s.apps)).toEqual(["qixi-source.desktop"]);
    const t = s.read();
    expect(t).toContain("\nName=Qixi\n");
    expect(t).toContain(`\nExec=${s.repo}/scripts/qixi-server.sh\n`);
    expect(t).toContain(`Name=Stop Qixi\nExec=${s.repo}/scripts/qixi-server.sh stop\n`);
    expect(t).toContain(`\nIcon=${s.repo}/apps/zhinu/web/public/icon.svg\n`);
    const words = /^Keywords=(.*)$/m.exec(t)![1]!.split(";");
    for (const w of ["zhinu", "niulang", "织女", "牛郎", "schematic", "cad"]) expect(words).toContain(w);
    // The installed Qixi is found by the same words.
    expect(/^Keywords=(.*)$/m.exec(desktopEntry("/x/qixi"))?.[1]).toBe(words.join(";"));
    expect(existsSync(s.backup)).toBe(false);

    const again = s.run();
    expect(again).toMatchObject({ code: 0, out: expect.stringContaining("already") });
    expect(s.read()).toBe(t);
    expect(readdirSync(s.apps)).toEqual(["qixi-source.desktop"]);
  });

  it("the two entries of before are moved, not deleted, and never over what is in the backup folder", () => {
    const s = setup();
    for (const a of ["zhinu", "niulang"]) writeFileSync(join(s.apps, `${a}.desktop`), old(a, s.repo));
    mkdirSync(s.backup, { recursive: true });
    writeFileSync(join(s.backup, "zhinu.desktop"), "older");
    const plan = s.run("--dry-run");
    expect(plan.out).toContain(`Would move ${join(s.apps, "niulang.desktop")} to ${join(s.backup, "niulang.desktop")}`);
    expect(readdirSync(s.apps).sort()).toEqual(["niulang.desktop", "zhinu.desktop"]);
    expect(readdirSync(s.backup)).toEqual(["zhinu.desktop"]);

    expect(s.run().code).toBe(0);
    expect(readdirSync(s.apps)).toEqual(["qixi-source.desktop"]);
    expect(readdirSync(s.backup).sort()).toEqual(["niulang.desktop", "zhinu-2.desktop", "zhinu.desktop"]);
    expect(readFileSync(join(s.backup, "zhinu.desktop"), "utf8")).toBe("older");
    expect(readFileSync(join(s.backup, "zhinu-2.desktop"), "utf8")).toBe(old("zhinu", s.repo));
  });

  it("an entry of that name that starts something else stays", () => {
    const s = setup();
    writeFileSync(join(s.apps, "zhinu.desktop"), old("zhinu", "/opt/other"));
    writeFileSync(join(s.apps, "niulang.desktop"), "[Desktop Entry]\nName=Mine\n");
    expect(s.run()).toMatchObject({ code: 0, out: expect.stringContaining("Left") });
    expect(readdirSync(s.apps).sort()).toEqual(["niulang.desktop", "qixi-source.desktop", "zhinu.desktop"]);
    expect(existsSync(s.backup)).toBe(false);
  });

  it("beside an installed Qixi: its entry isn't touched, and the names differ only while it is there", () => {
    const s = setup();
    const installed = desktopEntry(join(s.home, ".local/opt/qixi/app/qixi"));
    writeFileSync(join(s.apps, "qixi.desktop"), installed);
    s.run();
    expect(s.read("qixi.desktop")).toBe(installed);
    expect(s.read()).toContain("\nName=Qixi (source)\n");
    writeFileSync(join(s.apps, "qixi.desktop"), "[Desktop Entry]\nName=Something\n"); // not Setup's
    s.run();
    expect(s.read()).toContain("\nName=Qixi\n");
    expect(s.read("qixi.desktop")).toBe("[Desktop Entry]\nName=Something\n");
  });

  it("another checkout's entry stays unless asked; one whose checkout is gone is replaced", () => {
    const s = setup();
    const two = checkout(join(s.home, "second"));
    s.run();
    const mine = s.read();
    expect(s.runIn(two)).toMatchObject({ code: 1, out: expect.stringContaining("--take-over") });
    expect(s.read()).toBe(mine);
    expect(s.runIn(two, "--take-over").code).toBe(0);
    expect(s.read()).toContain(`X-Qixi-Source=${two}\n`);
    writeFileSync(join(s.apps, "qixi-source.desktop"), mine.replaceAll(s.repo, join(s.home, "gone")));
    expect(s.run().code).toBe(0);
    expect(s.read()).toBe(mine);
  });

  it("refuses a worktree, and a file of that name it didn't make", () => {
    const s = setup();
    writeFileSync(join(s.apps, "qixi-source.desktop"), "[Desktop Entry]\nName=Mine\n");
    expect(s.run()).toMatchObject({ code: 1, out: expect.stringContaining("left alone") });
    expect(s.read()).toBe("[Desktop Entry]\nName=Mine\n");
    const wt = join(s.home, "wt");
    mkdirSync(join(wt, "scripts"), { recursive: true });
    copyFileSync(join(REPO, "scripts/menu-entry.sh"), join(wt, "scripts/menu-entry.sh"));
    writeFileSync(join(wt, ".git"), "gitdir: elsewhere\n");
    expect(s.runIn(wt)).toMatchObject({ code: 1, out: expect.stringContaining("worktree") });
  });

  it("a folder with spaces and signs: quoted as the Desktop Entry specification says", () => {
    const s = setup("my $q % src");
    for (const a of ["zhinu"]) writeFileSync(join(s.apps, `${a}.desktop`), `[Desktop Entry]\nExec="${s.home}/plain/${a}"\n`);
    expect(s.run().code).toBe(0);
    expect(s.read()).toContain(`\nExec="${s.home}/my \\\\$q %% src/scripts/qixi-server.sh"\n`);
    expect(s.run().out).toContain("already");
  });
});

describe("one name and one icon (batch 51 item 1)", () => {
  const read = (f: string) => readFileSync(join(REPO, f), "utf8");
  it.each(["apps/zhinu/web/index.html", "apps/zhinu/web/public/popout.html", "apps/niulang/index.html", "apps/niulang/public/popout.html"])("%s: the tab says Qixi", (f) => {
    expect(/<title>(.*)<\/title>/.exec(read(f))?.[1]).toBe("Qixi");
    expect(read(f)).toContain(`<link rel="icon" type="image/svg+xml" href="/icon.svg" />`);
  });
  it("Niulang's page has the same icon file", () => expect(read("apps/niulang/public/icon.svg")).toBe(read("apps/zhinu/web/public/icon.svg")));
});
