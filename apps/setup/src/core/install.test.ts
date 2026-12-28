// Qixi Setup's core (Q0049): install, upgrade, downgrade, uninstall on a fake home and a fake payload.
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { describe, expect, it } from "vitest";
import { fakeHome, fakeHooks, fakePayload, SIMULATES_POSIX } from "./fixture.test-helpers.ts";
import { checkAppFiles, compareVersions, desktopEntry, detect, install, type InstallRecord, keepSetupFolder, planInstall, windowsSetupEntry, planUninstall, readPayload, uninstall, UNINSTALL_KEY, unpackPayloadFile } from "./install.ts";
import { installPaths, qixiConfigDir, qixiVenvPython } from "./platform.ts";

const payload = (v: string, o?: Parameters<typeof fakePayload>[1]) => {
  const p = readPayload(fakePayload(v, o));
  if ("error" in p) throw new Error(p.error);
  return p;
};
const record = (e: ReturnType<typeof fakeHome>) => JSON.parse(readFileSync(installPaths(e).installJson, "utf8")) as InstallRecord;

describe("paths on every system", () => {
  it("Windows: %LOCALAPPDATA%\\Programs\\Qixi, Start menu and desktop shortcuts", () => {
    const e = { platform: "win32" as const, arch: "x64", home: "C:\\Users\\tester", env: { LOCALAPPDATA: "C:\\Users\\tester\\AppData\\Local", APPDATA: "C:\\Users\\tester\\AppData\\Roaming" } };
    const p = installPaths(e);
    expect(p.appDir).toBe("C:\\Users\\tester\\AppData\\Local\\Programs\\Qixi\\app");
    expect(p.installJson).toBe("C:\\Users\\tester\\AppData\\Local\\Programs\\Qixi\\install.json");
    expect(p.menuShortcut).toBe("C:\\Users\\tester\\AppData\\Roaming\\Microsoft\\Windows\\Start Menu\\Programs\\Qixi.lnk");
    expect(qixiConfigDir(e)).toBe("C:\\Users\\tester\\.config\\zhinu");
    expect(qixiVenvPython(e)).toBe("C:\\Users\\tester\\.config\\zhinu\\python\\Scripts\\python.exe");
  });
  it("macOS: ~/Applications/Qixi.app, install.json outside the bundle", () => {
    const p = installPaths({ platform: "darwin", arch: "arm64", home: "/Users/tester", env: {} });
    expect(p.appDir).toBe("/Users/tester/Applications/Qixi.app");
    expect(p.installJson).toBe("/Users/tester/Library/Application Support/Qixi Setup/install.json");
    expect(p.menuShortcut).toBeUndefined();
  });
  it("Linux: ~/.local/opt/qixi and a .desktop entry in $XDG_DATA_HOME", () => {
    const p = installPaths({ platform: "linux", arch: "x64", home: "/home/tester", env: { XDG_DATA_HOME: "/home/tester/.data" } });
    expect(p.appDir).toBe("/home/tester/.local/opt/qixi/app");
    expect(p.menuShortcut).toBe("/home/tester/.data/applications/qixi.desktop");
  });
});

describe("versions", () => {
  it("compares numbers, not text, and a pre-release sorts before its release", () => {
    expect(compareVersions("0.1.10", "0.1.9")).toBe(1);
    expect(compareVersions("0.2.0-alpha.2", "0.2.0-alpha.10")).toBe(-1);
    expect(compareVersions("0.2.0-alpha.2", "0.2.0")).toBe(-1);
    expect(compareVersions("v1.0.0", "1.0.0")).toBe(0);
  });
});

describe("payloads", () => {
  it("refuses a manifest pointing outside the payload", () => {
    const dir = fakePayload("0.1.0", { app: "../elsewhere" });
    expect(readPayload(dir)).toMatchObject({ error: expect.stringContaining("inside the payload") });
  });
  it("refuses a bridge entry that isn't the installed program on a file inside the app (batch 40 c2)", () => {
    const bad: { command: string; args: string[]; env?: Record<string, string> }[] = [
      { command: "/usr/bin/curl", args: ["{app}/x.ts"] },
      { command: "{exe}", args: ["--anything"] },
      { command: "{exe}", args: ["{app}/../../evil.ts"] },
      { command: "{exe}", args: [] },
      { command: "{exe}", args: ["{app}/m.ts"], env: { X: 1 as unknown as string } },
      // review rq: no extra options (pointing the bridge elsewhere), no other environment, only a file under {app}/
      { command: "{exe}", args: ["{app}/m.ts", "--url", "ws://evil.example/rpc"] },
      { command: "{exe}", args: ["{app}/m.ts"], env: { ELECTRON_RUN_AS_NODE: "1", NODE_OPTIONS: "--require /tmp/x.js" } },
      { command: "{exe}", args: ["{app}/m.ts"], env: { ELECTRON_RUN_AS_NODE: "0" } },
      { command: "{exe}", args: ["{app}-other/m.ts"] },
      { command: "{exe}", args: ["{app}/{exe}"] },
    ];
    for (const mcp of bad) expect(readPayload(fakePayload("0.1.0", { mcp }))).toMatchObject({ error: expect.stringContaining('"mcp" entry') });
    expect(readPayload(fakePayload("0.1.0"))).not.toHaveProperty("error");
  });
  it("refuses a folder with no manifest", () => {
    const dir = fakePayload("0.1.0");
    expect(readPayload(join(dir, "app"))).toMatchObject({ error: expect.stringContaining("not a Qixi payload") });
  });
  it.skipIf(SIMULATES_POSIX)("unpacks a .tar.gz the person picks, with the system's tar", async () => {
    const e = fakeHome();
    const dir = fakePayload("0.3.0");
    const tgz = join(e.home, "qixi-0.3.0.tar.gz");
    execFileSync("tar", ["-czf", tgz, "-C", dirname(dir), dir.split("/").pop()!]);
    const { realRunner } = await import("./files.ts");
    const p = await unpackPayloadFile(e, tgz, { ...fakeHooks(), run: realRunner });
    expect("error" in p ? p.error : p.manifest.version).toBe("0.3.0");
  });
});

describe("install, upgrade, downgrade (Linux, fake home)", () => {
  it.skipIf(SIMULATES_POSIX)("installs: the app, install.json, the menu entry; designs untouched", async () => {
    const e = fakeHome();
    const kb = join(e.home, "Documents", "Qixi", "_kb");
    mkdirSync(kb, { recursive: true });
    writeFileSync(join(kb, "kb.json"), JSON.stringify({ kbSchemaVersion: 21 }));
    const plan = planInstall(e, payload("0.1.0"));
    expect(plan.kind).toBe("install");
    expect(plan.needsAcknowledge).toBe(false);
    const h = fakeHooks();
    const r = await install(e, payload("0.1.0"), {}, h);
    expect(r.ok).toBe(true);
    const p = installPaths(e);
    expect(readFileSync(join(p.appDir, "qixi"), "utf8")).toContain("Qixi 0.1.0");
    expect(statSync(join(p.appDir, "qixi")).mode & 0o111).toBeTruthy();
    const rec = record(e);
    expect(rec).toMatchObject({ version: "0.1.0", kbSchemaVersion: 21, executable: join(p.appDir, "qixi"), shortcuts: [p.menuShortcut] });
    expect(rec.mcp).toEqual({ command: join(p.appDir, "qixi"), args: [`${p.appDir}/resources/app/qixi/packages/mcp/src/main.ts`], env: { ELECTRON_RUN_AS_NODE: "1" } });
    expect(rec.history).toEqual([{ action: "install", version: "0.1.0", at: "2026-12-17T03:00:00.000Z" }]);
    const entry = readFileSync(p.menuShortcut!, "utf8");
    expect(entry).toContain(`Exec=${join(p.appDir, "qixi")} %U`);
    expect(entry).toContain("X-Qixi-Setup=1");
    expect(readFileSync(join(kb, "kb.json"), "utf8")).toContain("21");
    expect(h.calls).toEqual([]); // nothing run on Linux
    expect(detect(e).record?.version).toBe("0.1.0");
  });

  it("upgrades in place: old files gone, first install time kept, history grows", async () => {
    const e = fakeHome();
    await install(e, payload("0.1.0"), {}, fakeHooks());
    const first = record(e).installedAt;
    expect(planInstall(e, payload("0.2.0")).kind).toBe("upgrade");
    const r = await install(e, payload("0.2.0"), {}, { ...fakeHooks(), now: () => new Date("2026-12-18T00:00:00Z") });
    expect(r.ok).toBe(true);
    const p = installPaths(e);
    expect(existsSync(join(p.appDir, "resources", "only-in-0.1.0.txt"))).toBe(false);
    expect(existsSync(join(p.appDir, "resources", "only-in-0.2.0.txt"))).toBe(true);
    expect(existsSync(`${p.appDir}.qixi-old`) || existsSync(`${p.appDir}.qixi-new`)).toBe(false);
    const rec = record(e);
    expect(rec.installedAt).toBe(first);
    expect(rec.history.map((h) => [h.action, h.version, h.from])).toEqual([["install", "0.1.0", undefined], ["upgrade", "0.2.0", "0.1.0"]]);
  });

  it("downgrades with no format change without asking more", async () => {
    const e = fakeHome();
    await install(e, payload("0.2.0"), {}, fakeHooks());
    const plan = planInstall(e, payload("0.1.0"));
    expect(plan).toMatchObject({ kind: "downgrade", from: "0.2.0", to: "0.1.0", needsAcknowledge: false });
    expect((await install(e, payload("0.1.0"), {}, fakeHooks())).ok).toBe(true);
    expect(record(e).version).toBe("0.1.0");
  });

  it.skipIf(SIMULATES_POSIX)("warns before a downgrade across a knowledge-base format change and needs the person's tick", async () => {
    const e = fakeHome();
    const kb = join(e.home, "Documents", "Qixi");
    mkdirSync(join(kb, "_kb"), { recursive: true });
    writeFileSync(join(kb, "_kb", "kb.json"), JSON.stringify({ kbSchemaVersion: 22 }));
    await install(e, payload("0.2.0", { kbSchemaVersion: 22 }), {}, fakeHooks());
    const old = payload("0.1.0", { kbSchemaVersion: 21 });
    const plan = planInstall(e, old);
    expect(plan.needsAcknowledge).toBe(true);
    expect(plan.warnings.join(" ")).toContain(join(kb, "_kb", "local", "backups"));
    expect(plan.warnings.join(" ")).toContain("format 22");
    const refused = await install(e, old, {}, fakeHooks());
    expect(refused.ok).toBe(false);
    expect(record(e).version).toBe("0.2.0");
    expect((await install(e, old, { acknowledged: true }, fakeHooks())).ok).toBe(true);
    expect(record(e).version).toBe("0.1.0");
  });

  it("refuses a payload for another system", async () => {
    const e = fakeHome();
    const plan = planInstall(e, payload("0.1.0", { platform: "win32" }));
    expect(plan.blocked).toContain("Windows");
    expect((await install(e, payload("0.1.0", { platform: "win32" }), {}, fakeHooks())).ok).toBe(false);
    expect(existsSync(installPaths(e).appDir)).toBe(false);
  });

  it("quotes the .desktop Exec line for a home with spaces", () => {
    expect(desktopEntry("/home/a b/.local/opt/qixi/app/qixi")).toContain('Exec="/home/a b/.local/opt/qixi/app/qixi" %U');
    expect(desktopEntry('/x/"$q`/qixi')).toContain('Exec="/x/\\"\\$q\\`/qixi" %U');
  });
});

describe("one Qixi in the menus of each system (batch 51 item 1, Q0097)", () => {
  /** Every file under a folder, by its path from there. */
  const under = (dir: string): string[] => (existsSync(dir) ? readdirSync(dir, { recursive: true, withFileTypes: true }).filter((f) => !f.isDirectory()).map((f) => join(f.parentPath, f.name)) : []);
  it.skipIf(SIMULATES_POSIX)("Linux: one entry, also after an upgrade; a source checkout's own stays as it is", async () => {
    const e = fakeHome();
    const apps = dirname(installPaths(e).menuShortcut!), source = join(apps, "qixi-source.desktop");
    await install(e, payload("0.1.0"), {}, fakeHooks());
    expect(under(apps)).toEqual([join(apps, "qixi.desktop")]);
    writeFileSync(source, "[Desktop Entry]\nName=Qixi\nX-Qixi-Source=/src\n");
    await install(e, payload("0.2.0"), {}, fakeHooks());
    expect(under(apps).sort()).toEqual([source, join(apps, "qixi.desktop")]);
    expect(readFileSync(source, "utf8")).toBe("[Desktop Entry]\nName=Qixi\nX-Qixi-Source=/src\n");
    expect(readFileSync(join(apps, "qixi.desktop"), "utf8").match(/^Name=.*$/gm)).toEqual(["Name=Qixi"]);
    await uninstall(e, {}, fakeHooks());
    expect(under(apps)).toEqual([source]);
  });
  it("Windows: one in the Start menu, and one on the desktop only when ticked", async () => {
    for (const desktopShortcut of [false, true]) {
      const e = fakeHome("win32"), h = fakeHooks(), p = installPaths(e);
      await install(e, payload("0.1.0", { platform: "win32", executable: "Qixi.exe" }), { desktopShortcut }, h);
      expect(h.shortcuts.map((s) => s[0])).toEqual([p.menuShortcut, ...(desktopShortcut ? [p.desktopShortcut] : [])]);
    }
  });
  it("macOS: one app in Applications, no other shortcut", async () => {
    const e = fakeHome("darwin"), h = fakeHooks();
    await install(e, payload("0.1.0", { platform: "darwin", app: "app", executable: "Contents/MacOS/Qixi" }), {}, h);
    expect(readdirSync(join(e.home, "Applications"))).toEqual(["Qixi.app"]);
    expect(h.shortcuts).toEqual([]);
    expect(record(e).shortcuts).toEqual([]);
  });
});

describe("Windows (paths and commands checked with a fake runner on Linux)", () => {
  it("adds Start menu + desktop shortcuts, keeps Setup and registers the uninstall entry with reg.exe (no shell)", async () => {
    const e = fakeHome("win32");
    const setupExe = join(e.home, "Downloads", "Qixi Setup.exe");
    mkdirSync(dirname(setupExe), { recursive: true });
    writeFileSync(setupExe, "MZ fake");
    const h = fakeHooks();
    const r = await install(e, payload("0.1.0", { platform: "win32", executable: "Qixi.exe" }), { desktopShortcut: true, setupProgram: setupExe }, h);
    expect(r.ok).toBe(true);
    const p = installPaths(e);
    expect(h.shortcuts.map((s) => s[0])).toEqual([p.menuShortcut, p.desktopShortcut]);
    const copy = join(p.setupDir, "Qixi Setup.exe");
    expect(readFileSync(copy, "utf8")).toBe("MZ fake");
    const reg = h.calls.filter((c) => c.cmd === "reg");
    expect(reg.every((c) => c.args[0] === "add" && c.args[1] === UNINSTALL_KEY && c.args.at(-1) === "/f")).toBe(true);
    expect(reg.find((c) => c.args[3] === "UninstallString")?.args[7]).toBe(`"${copy}" --uninstall`);
    expect(record(e)).toMatchObject({ uninstallEntry: UNINSTALL_KEY, setupCopy: copy });

    const u = await uninstall(e, { runningProgram: copy }, h);
    expect(u.ok).toBe(true);
    expect(h.calls.find((c) => c.cmd === "reg" && c.args[0] === "delete")?.args).toEqual(["delete", UNINSTALL_KEY, "/f"]);
    // Setup can't delete itself while it runs: a hidden PowerShell does it later, the path passed in the environment.
    const ps = h.calls.find((c) => c.cmd === "powershell.exe");
    expect(ps?.env).toEqual({ QIXI_SETUP_REMOVE: p.setupDir, QIXI_SETUP_ROOT: p.root });
    expect(ps?.args.join(" ")).not.toContain(p.setupDir);
  });

  it("from the portable .exe: keeps a plain copy of Setup's folder without the payload, and the uninstall entry runs it (batch 40 q6)", async () => {
    const e = fakeHome("win32");
    // Setup as the portable .exe unpacks it into %TEMP%: its program, its code, the Qixi it carries.
    const unpacked = join(e.home, "AppData", "Local", "Temp", "quv4ia");
    mkdirSync(join(unpacked, "resources", "app", "src"), { recursive: true });
    mkdirSync(join(unpacked, "resources", "qp", "app"), { recursive: true });
    writeFileSync(join(unpacked, "qixi-setup.exe"), "MZ plain");
    writeFileSync(join(unpacked, "ffmpeg.dll"), "dll");
    writeFileSync(join(unpacked, "resources", "app", "src", "main.ts"), "// setup");
    writeFileSync(join(unpacked, "resources", "qp", "app", "big.bin"), "qixi");
    const download = join(e.home, "Downloads", "Qixi-Setup.exe");
    mkdirSync(dirname(download), { recursive: true });
    writeFileSync(download, "MZ portable");
    const folder = { dir: unpacked, exe: "qixi-setup.exe", skip: [join(unpacked, "resources", "qp")] };
    const h = fakeHooks();
    const pl = payload("0.1.0", { platform: "win32", executable: "Qixi.exe" });
    expect(planInstall(e, pl, { setupFolder: folder }).steps.join(" ")).toContain("without the Qixi it carries");
    const r = await install(e, pl, { setupProgram: download, setupFolder: folder }, h);
    expect(r.ok).toBe(true);
    const p = installPaths(e);
    const copy = join(p.setupDir, "qixi-setup.exe");
    expect(readFileSync(copy, "utf8")).toBe("MZ plain");
    expect(existsSync(join(p.setupDir, "ffmpeg.dll"))).toBe(true);
    expect(existsSync(join(p.setupDir, "resources", "app", "src", "main.ts"))).toBe(true);
    expect(existsSync(join(p.setupDir, "resources", "qp"))).toBe(false);
    expect(existsSync(join(p.setupDir, "Qixi Setup.exe"))).toBe(false); // never the portable .exe
    expect(existsSync(`${p.setupDir}.qixi-new`)).toBe(false);
    expect(h.calls.find((c) => c.cmd === "reg" && c.args[3] === "UninstallString")?.args[7]).toBe(`"${copy}" --uninstall`);
    expect(record(e)).toMatchObject({ setupCopy: copy });

    // An upgrade from a newer download replaces the copy; one run from the copy itself leaves it.
    writeFileSync(join(unpacked, "qixi-setup.exe"), "MZ plain 2");
    expect(keepSetupFolder(e, folder)).toBe(copy);
    expect(readFileSync(copy, "utf8")).toBe("MZ plain 2");
    expect(keepSetupFolder(e, { dir: p.setupDir, exe: "qixi-setup.exe", skip: [] })).toBe(copy);
    expect(readFileSync(copy, "utf8")).toBe("MZ plain 2");
    // AI apps run the kept copy's MCP face as Node on its own mcp-main.ts (round 2: the Electron app's --mcp exited).
    expect(windowsSetupEntry(e, copy)).toEqual({ command: copy, args: [join(p.setupDir, "resources", "app", "setup", "src", "mcp-main.ts")], env: { ELECTRON_RUN_AS_NODE: "1" } });
    // Setup's program missing from the folder: refused, the kept copy untouched.
    expect(() => keepSetupFolder(e, { ...folder, exe: "nope.exe" })).toThrow(/isn't in/);
    expect(readFileSync(copy, "utf8")).toBe("MZ plain 2");
  });
});

describe("macOS (with a fake runner)", () => {
  it("clears the quarantine flag on the installed app", async () => {
    const e = fakeHome("darwin");
    const h = fakeHooks();
    expect((await install(e, payload("0.1.0", { platform: "darwin", app: "app", executable: "Contents/MacOS/Qixi" }), {}, h)).ok).toBe(true);
    expect(h.calls).toEqual([{ cmd: "xattr", args: ["-dr", "com.apple.quarantine", installPaths(e).appDir] }]);
  });
});

describe("uninstall", () => {
  async function installed() {
    const e = fakeHome();
    const kb = join(e.home, "Documents", "Qixi");
    mkdirSync(join(kb, "_kb"), { recursive: true });
    writeFileSync(join(kb, "design.txt"), "mine");
    mkdirSync(qixiConfigDir(e), { recursive: true });
    writeFileSync(join(qixiConfigDir(e), "kb.json"), JSON.stringify({ path: kb }));
    await install(e, payload("0.1.0"), {}, fakeHooks());
    return { e, kb };
  }

  it("keeps designs and settings unless ticked", async () => {
    const { e, kb } = await installed();
    const plan = planUninstall(e);
    expect(plan.keeps.join(" ")).toContain(kb);
    const h = fakeHooks();
    const r = await uninstall(e, {}, h);
    expect(r.ok).toBe(true);
    const p = installPaths(e);
    expect(existsSync(p.appDir)).toBe(false);
    expect(existsSync(p.installJson)).toBe(false);
    expect(existsSync(p.menuShortcut!)).toBe(false);
    expect(existsSync(p.root)).toBe(false);
    expect(readFileSync(join(kb, "design.txt"), "utf8")).toBe("mine");
    expect(existsSync(qixiConfigDir(e))).toBe(true);
    expect(h.trashed).toEqual([]);
  });

  it("moves designs and settings to the trash only when ticked", async () => {
    const { e, kb } = await installed();
    const h = fakeHooks();
    expect((await uninstall(e, { removeDesigns: true, removeSettings: true }, h)).ok).toBe(true);
    expect(h.trashed).toEqual([kb, qixiConfigDir(e)]);
  });

  it("never deletes a folder install.json names unless it is where Setup installs", async () => {
    const { e } = await installed();
    const p = installPaths(e);
    const elsewhere = join(e.home, "precious");
    mkdirSync(elsewhere);
    const rec = record(e);
    writeFileSync(p.installJson, JSON.stringify({ ...rec, appDir: elsewhere }));
    const r = await uninstall(e, {}, fakeHooks());
    expect(r.ok).toBe(false);
    expect(existsSync(elsewhere)).toBe(true);
    expect(existsSync(p.appDir)).toBe(true);
  });

  it("leaves a menu entry the person changed", async () => {
    const { e } = await installed();
    const p = installPaths(e);
    writeFileSync(p.menuShortcut!, "[Desktop Entry]\nName=My own\n");
    await uninstall(e, {}, fakeHooks());
    expect(existsSync(p.menuShortcut!)).toBe(true);
  });

  it("says when nothing is installed", async () => {
    const r = await uninstall(fakeHome(), {}, fakeHooks());
    expect(r).toMatchObject({ ok: false, error: expect.stringContaining("isn't installed") });
  });
});

describe("the payload's file list (payload format 3, batch 40 q5: Windows' path limit)", () => {
  /** A payload with a file list naming every file of its app (as build-setup.sh writes it). */
  const listed = (v: string, extra: string[] = []) => {
    const dir = fakePayload(v, { payloadSchemaVersion: 3, files: "app-files.txt" });
    writeFileSync(join(dir, "app-files.txt"), ["qixi", `resources/only-in-${v}.txt`, ...extra].join("\n") + "\n");
    return dir;
  };
  it("installs a complete payload and says it checked every file", async () => {
    const e = fakeHome();
    const p = readPayload(listed("0.2.0"));
    if ("error" in p) throw new Error(p.error);
    const r = await install(e, p, {}, fakeHooks());
    expect(r.ok).toBe(true);
    expect(r.lines.join("\n")).toContain("all 2 files of Qixi 0.2.0 are in place");
  });
  it("refuses a payload missing a listed file (as Windows drops one past MAX_PATH) and changes nothing", async () => {
    const e = fakeHome();
    expect((await install(e, payload("0.1.0"), {}, fakeHooks())).ok).toBe(true);
    const p = readPayload(listed("0.2.0", ["resources/app/qixi/node_modules/deep/gone.mjs"]));
    if ("error" in p) throw new Error(p.error);
    const r = await install(e, p, {}, fakeHooks());
    expect(r.ok).toBe(false);
    expect(r.error).toMatch(/incomplete: 1 of its 3 files are missing.*gone\.mjs.*Nothing was changed/);
    expect(record(e).version).toBe("0.1.0");
    expect(existsSync(join(installPaths(e).appDir, "resources", "only-in-0.1.0.txt"))).toBe(true);
  });
  it("Windows: refuses when a file would land deeper than 259 characters in the installed app", async () => {
    const e = fakeHome("win32");
    const deep = `resources/${"d".repeat(120)}/${"f".repeat(120)}.mjs`;
    const dir = fakePayload("0.2.0", { payloadSchemaVersion: 3, files: "app-files.txt", platform: "win32", executable: "qixi" });
    mkdirSync(dirname(join(dir, "app", deep)), { recursive: true });
    writeFileSync(join(dir, "app", deep), "x");
    writeFileSync(join(dir, "app-files.txt"), ["qixi", "resources/only-in-0.2.0.txt", deep].join("\n") + "\n");
    const p = readPayload(dir);
    if ("error" in p) throw new Error(p.error);
    const r = await install(e, p, {}, fakeHooks());
    expect(r.ok).toBe(false);
    expect(r.error).toMatch(/deeper than Windows' 260-character limit/);
    expect(existsSync(installPaths(e).appDir)).toBe(false);
  });
  it("refuses a manifest whose file list is missing, and reads format 2 and 1 payloads as before", () => {
    const dir = fakePayload("0.2.0", { payloadSchemaVersion: 3, files: "app-files.txt" });
    expect(readPayload(dir)).toMatchObject({ error: expect.stringContaining("file list (app-files.txt) is missing") });
    expect(readPayload(fakePayload("0.2.0", { payloadSchemaVersion: 2 }))).not.toHaveProperty("error");
    expect(readPayload(fakePayload("0.2.0", { payloadSchemaVersion: 4 }))).toMatchObject({ error: expect.stringContaining("needs a newer Setup") });
  });
  it("checkAppFiles names the missing files and the over-long ones, longest first", () => {
    const dir = listed("0.3.0");
    const c = checkAppFiles(join(dir, "app"), ["qixi", "nope.js", "a/" + "b".repeat(300)], true, "C:\\Users\\u\\AppData\\Local\\Programs\\Qixi\\app", { join: (...p: string[]) => p.join("\\") });
    expect(c.missing).toEqual(["nope.js", "a/" + "b".repeat(300)]);
    expect(c.tooLong).toHaveLength(1);
    expect(c.tooLong[0]!.length).toBeGreaterThan(259);
  });
});
