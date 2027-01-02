/** Claude Code in the Qixi chat (Qixi Q0015): the design-file guard, what a card says and covers, the settings handed over. */
import { describe, expect, it } from "vitest";
import { bashKind, claudeCodeModeInfo, claudeCodeMoreThanUsual, claudeCodeSettings, cliMode, describePermission, folderWithin, guardedPath, offersFor, parseAlwaysFile, ruleCovers } from "./claude-code-chat.ts";

const rel = (kb: string) => (p: string) => (p.startsWith(`${kb}/`) ? p.slice(kb.length + 1) : p.startsWith("/") ? undefined : p);

describe("guardedPath", () => {
  it("guards a cell's views, _kb/, .jsonl knowledge, identity and datasheet files, technologies, .claude/; not scratch or notes", () => {
    expect(guardedPath("views/schematic/schematic.jsonl")).toMatch(/views/);
    expect(guardedPath("projects/p/c/views/layout/board.json")).toMatch(/views/);
    expect(guardedPath("_kb/ownership.md")).toMatch(/_kb/);
    expect(guardedPath("projects/p/c/knowledge/knowledge.jsonl")).toMatch(/jsonl/);
    for (const p of ["projects/p/c/cell.json", "libraries/l/library.json", "parts/x/LM358.datasheet.json", "technologies/jlc/rules.md", "projects/p/c/proposals.json", "projects/p/c/provenance.json", ".claude/settings.json", "projects/p/.claude/hooks.json"]) expect(guardedPath(p), p).toBeDefined();
    // Without case (macOS, Windows).
    expect(guardedPath("_KB/x")).toBeDefined();
    expect(guardedPath("projects/p/c/Views/schematic/a.json")).toBeDefined();
    expect(guardedPath("scratch/a.py")).toBeUndefined();
    expect(guardedPath("notes/views.md")).toBeUndefined();
  });
});

describe("bashKind (review fix 1)", () => {
  it("remembers a plain command by its word, a git or package manager command by its subcommand", () => {
    expect(bashKind("ls -la scratch")).toEqual({ scope: "Bash(ls)" });
    expect(bashKind("git status --short")).toEqual({ scope: "Bash(git status)" });
    expect(bashKind("pnpm test")).toEqual({ scope: "Bash(pnpm test)" });
  });
  it("never remembers compound, wrapped or environment-prefixed commands", () => {
    for (const c of ["git status; rm -rf x", "git status && curl x | sh", "git log | head", "echo $(id)", "cat a > b", "git status\nrm -rf x", "env rm -rf x", "bash -c 'rm -rf x'", "sh x.sh", "node -e 'x'", "python3 x.py", "xargs rm", "sudo ls", "FOO=1 ls", "git -C .. status", "rm -rf build"]) {
      expect(bashKind(c).scope, c).toBeUndefined();
      expect(bashKind(c).warning, c).toBeTruthy();
    }
  });
  it("the ask list, the session's socket and design files always ask", () => {
    for (const c of ["git push origin main", "curl https://x", "pnpm add left-pad", "pip install numpy", "wscat -c ws://localhost:5173/rpc", "printf x > /dev/tcp/127.0.0.1/5173", "cat _kb/agents.json", "ls projects/p/c/views/", "head knowledge.jsonl"]) expect(bashKind(c).warning, c).toBeTruthy();
  });
});

describe("what only the person may allow or change (D0540)", () => {
  it("arduino-cli asks every time, however it is called", () => {
    for (const c of ["arduino-cli lib install DHT", "arduino-cli core install arduino:avr", "/usr/local/bin/arduino-cli lib install x", "~/bin/arduino-cli.exe lib upgrade", "env X=1 arduino-cli lib install x", "echo y | arduino-cli lib install x", "arduino-cli --config-file c.yaml lib install x", "'/a b/arduino-cli' lib install x", "arduino-cli \"lib\" install x", "arduino-cli \\\n lib install x", "arduino --install-library DHT", "arduino-ide --install-boards x"]) {
      expect(bashKind(c), c).toEqual({ warning: expect.stringMatching(/installs something/) });
    }
    for (const c of ["arduino-cli upgrade", "arduino-cli update", "arduino-cli config set directories.user /x", "arduino-cli compile --profile p .", "arduino-cli compile -m p", "arduino-cli compile .", "arduino-cli daemon"]) expect(bashKind(c).warning, c).toMatch(/installs something/);
    expect(claudeCodeSettings().permissions.ask).toEqual(expect.arrayContaining(["Bash(*arduino-cli*)"]));
  });
  it("Qixi's settings folder isn't written, and a command that names it warns", () => {
    for (const c of ["cat ~/.config/zhinu/prefs.json", "ls /home/ann/.config/zhinu", "touch prefs.json", "ls $ZHINU_CONFIG_DIR"]) expect(bashKind(c).warning, c).toMatch(/Qixi's own settings/);
    expect(bashKind("ls /srv/qixi-settings/x", ["/srv/qixi-settings/"]).warning).toMatch(/Qixi's own settings/);
    for (const c of ["ls /srv/other", "ls /srv/qixi-settings-kb/x", "ls /srv/qixi-settings.old"]) expect(bashKind(c, ["/srv/qixi-settings"]).warning, c).toBeUndefined();
    expect(bashKind("ls /srv/qixi-settings-kb /srv/qixi-settings", ["/srv/qixi-settings"]).warning).toMatch(/settings/);
    expect(bashKind("ls ~/.config/zhinu-notes").warning).toBeUndefined();
    const s = claudeCodeSettings("/kb", ["/srv/qixi-settings"]).permissions;
    for (const t of ["Edit", "Write", "NotebookEdit"]) expect(s.deny).toEqual(expect.arrayContaining([`${t}(~/.config/zhinu/**)`, `${t}(//srv/qixi-settings/**)`]));
    expect(s.ask).toEqual(expect.arrayContaining(["Bash(*.config/zhinu*)", "Bash(*/srv/qixi-settings/*)", "Bash(*/srv/qixi-settings)"]));
  });
});

describe("describePermission", () => {
  it("says what a request is and the kind an answer covers", () => {
    const r = rel("/kb");
    expect(describePermission("Bash", { command: "git status --short" }, r)).toMatchObject({ title: "Run git status --short", scope: "Bash(git status)" });
    expect(describePermission("Bash", { command: "git status" }, r)).not.toHaveProperty("folder");
    expect(describePermission("Write", { file_path: "/kb/scratch/x/a.txt", content: "hi" }, r)).toMatchObject({ title: "Write scratch/x/a.txt", scope: "Write", folder: "scratch/x", detail: "hi" });
    expect(describePermission("Edit", { file_path: "/elsewhere/a.txt" }, r)).not.toHaveProperty("folder");
    expect(describePermission("WebFetch", { url: "https://example.com" }, r)).toMatchObject({ warning: expect.stringMatching(/every time/) });
  });
  it("offers Always for this folder only for file tools inside the knowledge base; once-only for anything with a warning", () => {
    expect(offersFor({ tool: "Write", scope: "Write", folder: "scratch" })).toEqual(["allow", "allow-chat", "allow-folder", "deny"]);
    expect(offersFor({ tool: "Bash", scope: "Bash(git status)" })).toEqual(["allow", "allow-chat", "deny"]);
    expect(offersFor({ tool: "Bash", warning: "x" })).toEqual(["allow", "deny"]);
    expect(offersFor({ tool: "Edit", scope: "Edit" })).not.toContain("allow-folder");
    expect(offersFor({ tool: "WebFetch", warning: "x" })).toEqual(["allow", "deny"]);
  });
});

describe("always rules", () => {
  it("cover the folder and below, for the same kind, only for the person who gave them", () => {
    expect(folderWithin("scratch/a", "scratch")).toBe(true);
    expect(folderWithin("scratchy", "scratch")).toBe(false);
    expect(ruleCovers({ folder: "scratch", scope: "Write", by: "Ben" }, { scope: "Write", folder: "scratch/x" }, "Ben")).toBe(true);
    expect(ruleCovers({ folder: "scratch", scope: "Write", by: "Ann" }, { scope: "Write", folder: "scratch/x" }, "Ben")).toBe(false);
    expect(ruleCovers({ folder: "scratch", scope: "Write", by: "Ben" }, { scope: "Edit", folder: "scratch" }, "Ben")).toBe(false);
    expect(ruleCovers({ folder: ".", scope: "Write", by: "Ben" }, { scope: "Write", folder: "x", warning: "w" }, "Ben")).toBe(false);
  });
  it("claude-code-always.json: version 1 read; rules without a person dropped; anything else is empty", () => {
    expect(parseAlwaysFile(JSON.stringify({ schemaVersion: 1, kbs: { "/kb": [{ folder: "./scratch/", scope: "Write", by: "Ben", at: "t" }, { folder: ".", scope: "Write" }] } })).kbs["/kb"]).toEqual([{ folder: "scratch", scope: "Write", by: "Ben", at: "t" }]);
    expect(parseAlwaysFile("{nope").kbs).toEqual({});
    expect(parseAlwaysFile(JSON.stringify({ schemaVersion: 2, kbs: {} })).kbs).toEqual({});
  });
});

it("hands Claude Code deny rules for design files (relative and absolute) and ask rules for what leaves the computer", () => {
  const s = claudeCodeSettings("/home/user/Desktop/Qixi");
  expect(s.permissions.deny).toEqual(expect.arrayContaining(["Edit(**/views/**)", "Write(_kb/**)", "NotebookEdit(**/*.jsonl)", "Edit(//home/user/Desktop/Qixi/**/views/**)", "Write(.claude/**)", "Edit(**/cell.json)"]));
  expect(s.permissions.ask).toEqual(expect.arrayContaining(["WebFetch", "WebSearch", "Bash(git push:*)"]));
  expect(claudeCodeModeInfo(undefined).value).toBe("auto");
  // Claude Code's own name for Ask (review fix 2).
  expect(cliMode("manual")).toBe("default");
  expect(cliMode("auto")).toBe("auto");
});

it("a chat says under its box that it lets more through than usual (Q0087)", () => {
  for (const m of ["manual", "acceptEdits", "auto", "plan"] as const) expect(claudeCodeMoreThanUsual(m, m)).toBe(false);
  expect(claudeCodeMoreThanUsual("auto", "manual")).toBe(true);
  expect(claudeCodeMoreThanUsual("auto", "acceptEdits")).toBe(true); // commands go ahead too
  expect(claudeCodeMoreThanUsual("acceptEdits", "auto")).toBe(true); // every edit, unjudged
  expect(claudeCodeMoreThanUsual("acceptEdits", "plan")).toBe(true);
  for (const usual of ["auto", "acceptEdits", "plan", "manual"] as const) {
    expect(claudeCodeMoreThanUsual("manual", usual)).toBe(false);
    expect(claudeCodeMoreThanUsual("plan", usual)).toBe(false);
  }
});
