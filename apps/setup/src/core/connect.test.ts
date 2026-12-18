// Qixi Setup (Q0049): Connect your AI, extras and the AI's suggestion, on a fake home. Never the real home's configs.
import { chmodSync, existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { AI_APPS, applyConnect, connectState, otherAppLines, planConnect } from "./connect.ts";
import { extrasState, numpySteps, pythonSteps, runExtra, stepCommand } from "./extras.ts";
import { fakeHome, fakeRunner, SIMULATES_POSIX } from "./fixture.test-helpers.ts";
import { qixiVenv, qixiVenvPython, setupStateDir } from "./platform.ts";
import { readRecommend, recommend } from "./state.ts";

const SETUP = { command: "/opt/Qixi-Setup.AppImage", args: ["--mcp"] };
// Qixi's own bridge as install.json holds it (batch 40 c2): the installed program, run as Node, on the bridge's main.ts.
const QIXI = { command: "/home/t/.local/opt/qixi/app/qixi", args: ["/home/t/.local/opt/qixi/app/resources/app/qixi/packages/mcp/src/main.ts"], env: { ELECTRON_RUN_AS_NODE: "1" } };

describe("config files on every system", () => {
  it("knows each app's file", () => {
    const files = (platform: "linux" | "darwin" | "win32", home: string, env: Record<string, string> = {}) => Object.fromEntries(AI_APPS.map((a) => [a.id, a.file({ platform, arch: "x64", home, env })]));
    expect(files("linux", "/home/t")).toEqual({
      "claude-desktop": "/home/t/.config/Claude/claude_desktop_config.json",
      "claude-code": "/home/t/.claude.json",
      "copilot-cli": "/home/t/.copilot/mcp-config.json",
      vscode: "/home/t/.copilot/mcp-config.json", // the Copilot user file (VS Code docs, read 2026-12-17)
    });
    expect(files("darwin", "/Users/t")["claude-desktop"]).toBe("/Users/t/Library/Application Support/Claude/claude_desktop_config.json");
    expect(files("darwin", "/Users/t").vscode).toBe("/Users/t/.copilot/mcp-config.json");
    // COPILOT_HOME moves Copilot's folder, for Copilot CLI and VS Code alike.
    expect(files("linux", "/home/t", { COPILOT_HOME: "/home/t/cp" })["copilot-cli"]).toBe("/home/t/cp/mcp-config.json");
    expect(files("linux", "/home/t", { COPILOT_HOME: "/home/t/cp" }).vscode).toBe("/home/t/cp/mcp-config.json");
    expect(files("win32", "C:\\Users\\t", { APPDATA: "C:\\Users\\t\\AppData\\Roaming" })).toEqual({
      "claude-desktop": "C:\\Users\\t\\AppData\\Roaming\\Claude\\claude_desktop_config.json",
      "claude-code": "C:\\Users\\t\\.claude.json",
      "copilot-cli": "C:\\Users\\t\\.copilot\\mcp-config.json",
      vscode: "C:\\Users\\t\\.copilot\\mcp-config.json",
    });
  });
});

describe("connect your AI", () => {
  it.skipIf(SIMULATES_POSIX)("shows the change, then adds only the qixi entry, keeping everything else, the file's mode and a backup", () => {
    const e = fakeHome();
    const file = join(e.home, ".config", "Claude", "claude_desktop_config.json");
    mkdirSync(join(e.home, ".config", "Claude"), { recursive: true });
    const before = { globalShortcut: "Ctrl+Space", mcpServers: { other: { command: "x", args: [] } } };
    writeFileSync(file, JSON.stringify(before, null, 4));
    chmodSync(file, 0o600);
    expect(connectState(e, AI_APPS[0]!, SETUP)).toBe("not-connected");
    const plan = planConnect(e, "claude-desktop", SETUP);
    expect(plan).toMatchObject({ action: "write", file, after: { command: SETUP.command, args: ["--mcp"] } });
    expect(plan.before).toBeUndefined();
    expect(readFileSync(file, "utf8")).toBe(JSON.stringify(before, null, 4)); // planning writes nothing
    const r = applyConnect(e, plan, new Date("2026-12-17T03:00:00Z"));
    expect(r.ok).toBe(true);
    const after = JSON.parse(readFileSync(file, "utf8"));
    expect(after).toEqual({ globalShortcut: "Ctrl+Space", mcpServers: { other: { command: "x", args: [] }, qixi: { command: SETUP.command, args: ["--mcp"] } } });
    expect(readFileSync(file, "utf8")).toMatch(/^\{\n {4}"/); // its indentation kept
    expect(statSync(file).mode & 0o777).toBe(0o600);
    expect(r.backup?.startsWith(join(setupStateDir(e), "backups", "claude-desktop"))).toBe(true);
    expect(JSON.parse(readFileSync(r.backup!, "utf8"))).toEqual(before);
    expect(connectState(e, AI_APPS[0]!, SETUP)).toBe("connected-setup");
    expect(planConnect(e, "claude-desktop", SETUP).action).toBe("none");
  });

  it("switches to Qixi's own bridge, then removes it, each with a backup", () => {
    const e = fakeHome();
    writeFileSync(join(e.home, ".claude.json"), JSON.stringify({ numStartups: 3, mcpServers: {} }));
    expect(applyConnect(e, planConnect(e, "claude-code", SETUP)).ok).toBe(true);
    const sw = planConnect(e, "claude-code", QIXI);
    expect(sw.before).toEqual({ type: "stdio", command: SETUP.command, args: ["--mcp"] });
    expect(sw.after).toEqual({ type: "stdio", command: QIXI.command, args: QIXI.args, env: QIXI.env });
    expect(applyConnect(e, sw).ok).toBe(true);
    expect(connectState(e, AI_APPS[1]!, SETUP, QIXI)).toBe("connected-qixi");
    expect(applyConnect(e, planConnect(e, "claude-code", QIXI, "remove")).ok).toBe(true);
    expect(JSON.parse(readFileSync(join(e.home, ".claude.json"), "utf8"))).toEqual({ numStartups: 3, mcpServers: {} });
    expect(readdirSync(join(setupStateDir(e), "backups", "claude-code")).length).toBeGreaterThanOrEqual(2);
  });

  it("switches every one of the four apps to Qixi's own bridge: the installed program, never Setup's (batch 40 c2)", () => {
    const e = fakeHome();
    mkdirSync(join(e.home, ".config", "Claude"), { recursive: true });
    mkdirSync(join(e.home, ".claude"));
    mkdirSync(join(e.home, ".copilot"));
    for (const id of ["claude-desktop", "claude-code", "copilot-cli", "vscode"] as const) {
      const plan = planConnect(e, id, QIXI);
      expect(plan.action === "write" || plan.action === "none").toBe(true); // VS Code shares Copilot CLI's file and entry
      const after = plan.after as { command: string; args: string[]; env: Record<string, string> };
      expect(after.command).toBe(QIXI.command);
      expect(after.args).toEqual(QIXI.args);
      expect(after.env).toEqual({ ELECTRON_RUN_AS_NODE: "1" });
      expect(JSON.stringify(after)).not.toContain("Setup");
      if (plan.action === "write") expect(applyConnect(e, plan).ok).toBe(true);
      expect(connectState(e, AI_APPS.find((a) => a.id === id)!, SETUP, QIXI)).toBe("connected-qixi");
    }
    // Claude Code's own command line for the same entry, with the env first (its docs).
    expect(planConnect(e, "claude-code", QIXI).command).toContain("--env ELECTRON_RUN_AS_NODE=1 --transport stdio --scope user qixi --");
  });

  it("refuses to write if the file changed after it was shown", () => {
    const e = fakeHome();
    const file = join(e.home, ".copilot", "mcp-config.json");
    mkdirSync(join(e.home, ".copilot"));
    writeFileSync(file, "{}");
    const plan = planConnect(e, "copilot-cli", SETUP);
    writeFileSync(file, JSON.stringify({ mcpServers: { mine: {} } }));
    const r = applyConnect(e, plan);
    expect(r.ok).toBe(false);
    expect(JSON.parse(readFileSync(file, "utf8"))).toEqual({ mcpServers: { mine: {} } });
  });

  it("creates the file for an app that's there but has none yet (Copilot CLI's entry shape)", () => {
    const e = fakeHome();
    mkdirSync(join(e.home, ".copilot"));
    const r = applyConnect(e, planConnect(e, "copilot-cli", SETUP));
    expect(r.ok).toBe(true);
    expect(r.backup).toBeUndefined();
    expect(JSON.parse(readFileSync(join(e.home, ".copilot", "mcp-config.json"), "utf8"))).toEqual({ mcpServers: { qixi: { type: "stdio", command: SETUP.command, args: ["--mcp"], tools: ["*"] } } });
  });

  it("never rewrites a file with comments: lines to paste instead", () => {
    const e = fakeHome();
    const dir = join(e.home, ".copilot");
    mkdirSync(dir, { recursive: true });
    const text = '{\n  // my servers\n  "mcpServers": {}\n}\n';
    writeFileSync(join(dir, "mcp-config.json"), text);
    const plan = planConnect(e, "vscode", SETUP);
    expect(plan.action).toBe("manual");
    expect(JSON.parse(plan.snippet)).toEqual({ mcpServers: { qixi: { type: "stdio", command: SETUP.command, args: ["--mcp"], tools: ["*"] } } });
    expect(applyConnect(e, plan).ok).toBe(false);
    expect(readFileSync(join(dir, "mcp-config.json"), "utf8")).toBe(text);
  });

  it("VS Code: found by its User folder, writes the Copilot user file (not the profile mcp.json), shared with Copilot CLI", () => {
    const e = fakeHome();
    const user = join(e.home, ".config", "Code", "User");
    mkdirSync(user, { recursive: true });
    const vs = AI_APPS.find((a) => a.id === "vscode")!;
    const cli = AI_APPS.find((a) => a.id === "copilot-cli")!;
    expect(connectState(e, vs, SETUP)).toBe("not-connected");
    expect(connectState(e, cli, SETUP)).toBe("not-found");
    const r = applyConnect(e, planConnect(e, "vscode", SETUP));
    expect(r.ok).toBe(true);
    expect(existsSync(join(user, "mcp.json"))).toBe(false);
    expect(JSON.parse(readFileSync(join(e.home, ".copilot", "mcp-config.json"), "utf8"))).toEqual({ mcpServers: { qixi: { type: "stdio", command: SETUP.command, args: ["--mcp"], tools: ["*"] } } });
    expect(connectState(e, vs, SETUP)).toBe("connected-setup");
    expect(connectState(e, cli, SETUP)).toBe("connected-setup");
    // Removing it from Copilot CLI's card says VS Code loses it too (one file, one entry; batch 40 rf).
    const rm = planConnect(e, "copilot-cli", SETUP, "remove");
    expect(rm.sharedWith).toEqual(["VS Code (Copilot)"]);
    const done = applyConnect(e, rm);
    expect(done.message).toContain("VS Code (Copilot) reads the same file, so Qixi is gone there too");
    expect(connectState(e, vs, SETUP)).toBe("not-connected");
    expect(planConnect(e, "claude-code", SETUP).sharedWith).toBeUndefined();
  });

  it("command lines: Copilot CLI's own, Claude Code's with --env first", () => {
    const e = fakeHome();
    expect(planConnect(e, "copilot-cli", SETUP).command).toBe("copilot mcp add qixi -- /opt/Qixi-Setup.AppImage --mcp");
    const withEnv = { ...SETUP, env: { A: "1" } };
    expect(planConnect(e, "copilot-cli", withEnv).command).toBeUndefined();
    expect(planConnect(e, "claude-code", withEnv).command).toBe("claude mcp add --env A=1 --transport stdio --scope user qixi -- /opt/Qixi-Setup.AppImage --mcp");
  });

  it("an app not on this computer: lines to paste, nothing created", () => {
    const e = fakeHome();
    const plan = planConnect(e, "claude-desktop", SETUP);
    expect(plan.action).toBe("manual");
    expect(existsSync(join(e.home, ".config", "Claude"))).toBe(false);
    expect(planConnect(e, "claude-code", SETUP).command).toBe("claude mcp add --transport stdio --scope user qixi -- /opt/Qixi-Setup.AppImage --mcp");
    expect(otherAppLines(SETUP).command).toBe("/opt/Qixi-Setup.AppImage --mcp");
  });
});

describe("extras", () => {
  const withPath = (bins: string[]) => {
    const e = fakeHome();
    const bin = join(e.home, "bin");
    mkdirSync(bin);
    for (const b of bins) {
      writeFileSync(join(bin, b), "#!/bin/sh\n");
      chmodSync(join(bin, b), 0o755);
    }
    e.env.PATH = bin;
    return { e, bin };
  };

  it.skipIf(SIMULATES_POSIX)("Python on Linux: apt in a terminal (it asks for the password there)", () => {
    const { e, bin } = withPath(["apt-get", "xterm"]);
    const s = pythonSteps(e).steps;
    expect(s).toEqual([{ cmd: "sudo", args: ["apt-get", "install", "-y", "python3", "python3-venv"], shown: "sudo apt-get install -y python3 python3-venv", terminal: true }]);
    expect(stepCommand(e, s[0]!)).toEqual({ cmd: join(bin, "xterm"), args: ["-e", "sudo", "apt-get", "install", "-y", "python3", "python3-venv"] });
    expect(pythonSteps(withPath(["dnf"]).e).steps[0]?.args).toEqual(["dnf", "install", "-y", "python3"]);
  });

  it("Python on Windows (winget) and macOS (Homebrew, else python.org)", () => {
    // Without winget (Windows' App Installer): python.org's page instead. (winget's own line is checked on Windows, n5's CI.)
    const win = fakeHome("win32");
    expect(pythonSteps(win)).toMatchObject({ steps: [], link: "https://www.python.org/downloads/windows/" });
    const mac = fakeHome("darwin");
    expect(pythonSteps(mac)).toMatchObject({ steps: [], link: "https://www.python.org/downloads/macos/" });
  });

  it.skipIf(SIMULATES_POSIX)("numpy and scipy need Python first, then go into Qixi's own environment", () => {
    const e = fakeHome();
    expect(numpySteps(e).blocked).toBe("Install Python 3 first.");
    const s = numpySteps(e, { path: "/usr/bin/python3", args: [] }).steps.map((x) => x.shown);
    expect(s).toEqual([`/usr/bin/python3 -m venv ${qixiVenv(e)}`, `${qixiVenvPython(e)} -m pip install --disable-pip-version-check numpy scipy`]);
  });

  it.skipIf(SIMULATES_POSIX)("runs the shown steps in order on the person's click, and reports what's found", async () => {
    const { e, bin } = withPath(["python3"]);
    const { run, calls } = fakeRunner((c) => (c.args.includes("--version") ? { stdout: "Python 3.12.3" } : undefined));
    const state = await extrasState(e, run);
    expect(state.find((x) => x.id === "python")?.found).toBe(`Python 3.12.3 (${join(bin, "python3")})`);
    const r = await runExtra(e, "numpy-scipy", run);
    expect(r.ok).toBe(true);
    expect(calls.filter((c) => !c.args.includes("--version") && c.args[0] !== "-I").map((c) => [c.cmd, ...c.args].join(" "))).toEqual([
      `${join(bin, "python3")} -m venv ${qixiVenv(e)}`,
      `${qixiVenvPython(e)} -m pip install --disable-pip-version-check numpy scipy`,
    ]);
  });
});

describe("the AI's suggestion", () => {
  it("is kept for the window, unknown ids dropped, nothing installed", () => {
    const e = fakeHome();
    const r = recommend(e, { install: true, extras: ["python", "rm -rf"], connect: ["claude-code", "nope"], note: "Python for plots" }, "claude-code 2.1", new Date("2026-12-17T03:00:00Z"));
    expect(r.ignored).toEqual(["rm -rf", "nope"]);
    expect(readRecommend(e)).toEqual({ install: true, extras: ["python"], connect: ["claude-code"], note: "Python for plots", by: "claude-code 2.1", at: "2026-12-17T03:00:00.000Z" });
  });
});
