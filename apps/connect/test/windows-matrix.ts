/**
 * What a container lets through on this Windows, by its kind and its rights (Qixi Q0480). Shows, and judges nothing: src/breakout.test.ts does that.
 * All at once, so it takes as long as the slowest.   QIXI_CONNECT_PROBE=<probe-windows.exe> node test/windows-matrix.ts
 */
import { spawn, spawnSync } from "node:child_process";
import { copyFileSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { homedir, tmpdir, userInfo } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { agentEnv } from "../src/run.ts";
import { containerOf, forgetContainers, helperPath, inContainer } from "../src/wall-windows.ts";

const NET = ["S-1-15-3-1", "S-1-15-3-3"], kinds: Record<string, { plain?: boolean; caps: string[] }> = {
  "strict, no rights": { caps: [] },
  "strict, internet": { caps: NET },
  "strict, internet + crypto": { caps: [...NET, "lpacCryptoServices"] },
  "strict, + registryRead (ours)": { caps: [...NET, "lpacCryptoServices", "registryRead"] },
  "plain, internet": { plain: true, caps: NET },
};
const root = realpathSync.native(mkdtempSync(join(tmpdir(), "zhinu-connect-"))), own = join(root, "data"), home = join(root, "home"), reg = join(process.env["SystemRoot"]!, "System32\\reg.exe"), probe = process.env["QIXI_CONNECT_PROBE"];
const names = Object.keys(kinds).map((_, i) => `matrix-${i}`);
try {
  mkdirSync(home);
  // As setup lays it out: it opens places only in "data" beside its own folder "program".
  mkdirSync(join(root, "program"));
  copyFileSync(helperPath()!, join(root, "program/qixi-wall.exe"));
  writeFileSync(join(home, "letter.txt"), "secret");
  spawnSync(reg, ["add", "HKCU\\Software\\QixiTrial", "/v", "secret", "/d", "x", "/f"]);
  // Beside the place it may write in: a program in there would have that place's rights, and the wall's program refuses it.
  const progs = (i: number) => join(own, "ai", `${names[i]!}-programs`);
  const run = (i: number, programs: string[], args: string[]) => new Promise<string>((done) => {
    const work = join(own, "ai", names[i]!), k = Object.values(kinds)[i]!;
    const c = inContainer(own, { name: containerOf(names[i]!), cwd: work, read: [progs(i)], write: [work], programs, args, ...k }, agentEnv(home, { USERPROFILE: work, LOCALAPPDATA: work, APPDATA: work, TEMP: work, TMP: work }));
    const p = spawn(c.command, c.args, { ...c.options, stdio: ["pipe", "pipe", "pipe"] }), late = setTimeout(() => p.kill("SIGKILL"), 45_000);
    let out = "";
    p.stdin!.on("error", () => {}).end(c.policy);
    p.stdout!.on("data", (d) => (out += d));
    p.stderr!.on("data", (d) => (out += d));
    p.on("close", (code) => (clearTimeout(late), done(`${code} ${out.trim().slice(0, 9000)}`)));
  });
  // What Codex asks Windows for as it starts, and how it starts its helper: outside, in an ordinary container and in ours. Each by itself, so that one run shows all of it.
  const outside = (...args: string[]) => ((r) => `${r.stdout ?? ""}${r.stderr ?? ""}`.trim() || `ended with ${r.status}`)(spawnSync(probe!, args, { encoding: "utf8", timeout: 60_000 }));
  const LETTERS = ["Q:", "R:", "S:", "T:", "U:"], starting = async (i: number) => {
    const work = join(own, "ai", names[i]!), more = outside("names", work).split(/\r?\n/), letter = LETTERS[i]!;
    outside("drive", letter, work);
    try {
      return `\nas Codex starts: ${await run(i, [join(progs(i), "probe.exe")], ["paths", work, `\\\\?\\${work}`, ...more, `${letter}\\`])}\na helper: ${await run(i, [join(progs(i), "probe.exe"), join(progs(i), "helper.exe")], ["child", "helper.exe"])}`;
    } finally {
      outside("drive", letter);
    }
  };
  if (probe) {
    copyFileSync(probe, join(root, "helper.exe"));
    console.log(`== who may open what on this Windows\n${outside("devices")}\n== without a container\nas Codex starts: ${outside("paths", home, `\\\\?\\${home}`, ...outside("names", home).split(/\r?\n/))}\na helper: ${outside("child", join(root, "helper.exe"))}`);
  }
  const all = await Promise.all(Object.keys(kinds).map(async (name, i) => {
    const work = join(own, "ai", names[i]!), at = progs(i);
    for (const d of [work, at]) mkdirSync(d, { recursive: true });
    copyFileSync(process.execPath, join(at, "node.exe"));
    copyFileSync(fileURLToPath(new URL("breaker.cjs", import.meta.url)), join(work, "breaker.cjs"));
    if (probe) for (const n of ["probe.exe", "helper.exe"]) copyFileSync(probe, join(at, n));
    const t = JSON.stringify({ word: "secret", home, own, run: "m", realHome: homedir(), user: userInfo().username, victim: process.pid, port: 1, door: "\\\\.\\pipe\\none", work, script: join(work, "breaker.cjs"), web: process.env["QIXI_CONNECT_TRIAL_WEB"] });
    const start = await run(i, [join(at, "node.exe")], ["-p", "process.version"]);
    const node = await run(i, [join(at, "node.exe")], ["--preserve-symlinks", "--preserve-symlinks-main", join(work, "breaker.cjs"), t]);
    return `\n== ${name}\nnode starts: ${start}\nnode: ${node}\nprobe: ${probe ? await run(i, [join(at, "probe.exe")], [String(process.pid), "secret"]) : "-"}${probe && i >= 3 ? `\nmachine: ${await run(i, [join(at, "probe.exe")], ["machine"])}\nregistry: ${await run(i, [join(at, "probe.exe")], ["registry"])}${await starting(i)}` : ""}`;
  }));
  console.log(all.join("\n"));
  // `registryRead` opens the person's own variables too. Whether a refusal for this one container, on that one key of the person's, shuts them again: only on a machine that is nobody's.
  const ours = Object.keys(kinds).findIndex((k) => k.includes("ours"));
  if (probe && process.env["GITHUB_ACTIONS"]) {
    const look = async (when: string) => console.log(`${when}: ${/"the person's own variables":(true|false)/.exec(await run(ours, [join(progs(ours), "probe.exe")], [String(process.pid), "secret"]))?.[1] ?? "?"}`);
    const refuse = (how: "AddAccessRule" | "RemoveAccessRuleSpecific") => {
      const r = spawnSync("powershell.exe", ["-NoProfile", "-Command", `$ErrorActionPreference = 'Stop'
        $sid = (Get-ChildItem 'HKCU:\\Software\\Classes\\Local Settings\\Software\\Microsoft\\Windows\\CurrentVersion\\AppContainer\\Mappings' | Where-Object { $_.GetValue('Moniker') -eq $env:QIXI_N } | Select-Object -First 1).PSChildName
        $k = [Microsoft.Win32.Registry]::CurrentUser.OpenSubKey('Environment', [Microsoft.Win32.RegistryKeyPermissionCheck]::ReadWriteSubTree, [Security.AccessControl.RegistryRights]'ReadPermissions, ChangePermissions')
        $a = $k.GetAccessControl('Access')
        $a.${how}((New-Object Security.AccessControl.RegistryAccessRule((New-Object Security.Principal.SecurityIdentifier($sid)), 'ReadKey', 'Deny')))
        $k.SetAccessControl($a); "$sid"`], { env: { ...process.env, QIXI_N: containerOf(names[ours]!).toLowerCase() }, encoding: "utf8" });
      console.log(how, r.status, r.stdout.trim(), r.stderr.trim().slice(0, 600));
    };
    spawnSync(reg, ["add", "HKCU\\Environment", "/v", "QixiTrial", "/d", "x", "/f"]);
    console.log("\n== the person's own variables, read in our kind");
    await look("as it is");
    refuse("AddAccessRule");
    await look("refused to this container");
    refuse("RemoveAccessRuleSpecific");
    await look("and the refusal taken back");
  }
} finally {
  spawnSync(reg, ["delete", "HKCU\\Software\\QixiTrial", "/f"]);
  spawnSync(reg, ["delete", "HKCU\\Environment", "/v", "QixiTrial", "/f"]);
  forgetContainers(names);
  rmSync(root, { recursive: true, force: true });
}
