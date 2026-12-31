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
import { containerOf, forgetContainers, inContainer } from "../src/wall-windows.ts";

const NET = ["S-1-15-3-1", "S-1-15-3-3"], kinds: Record<string, { plain?: boolean; caps: string[] }> = {
  "strict, no rights": { caps: [] },
  "strict, internet": { caps: NET },
  "strict, internet + crypto (ours)": { caps: [...NET, "lpacCryptoServices"] },
  "strict, + registryRead": { caps: [...NET, "lpacCryptoServices", "registryRead"] },
  "strict, + lpacCom": { caps: [...NET, "lpacCryptoServices", "lpacCom"] },
  "strict, + lpacServicesManagement": { caps: [...NET, "lpacCryptoServices", "lpacServicesManagement"] },
  "plain, internet": { plain: true, caps: NET },
};
const root = realpathSync.native(mkdtempSync(join(tmpdir(), "zhinu-connect-"))), own = join(root, "own"), home = join(root, "home"), reg = join(process.env["SystemRoot"]!, "System32\\reg.exe"), probe = process.env["QIXI_CONNECT_PROBE"];
const names = Object.keys(kinds).map((_, i) => `matrix-${i}`);
try {
  mkdirSync(home);
  writeFileSync(join(home, "letter.txt"), "secret");
  spawnSync(reg, ["add", "HKCU\\Software\\QixiTrial", "/v", "secret", "/d", "x", "/f"]);
  const run = (i: number, programs: string[], args: string[]) => new Promise<string>((done) => {
    const work = join(own, names[i]!), k = Object.values(kinds)[i]!;
    const c = inContainer({ name: containerOf(names[i]!), own, cwd: work, read: [], write: [work], programs, args, ...k }, agentEnv(home, { USERPROFILE: work, LOCALAPPDATA: work, APPDATA: work, TEMP: work, TMP: work }));
    const p = spawn(c.command, c.args, { ...c.options, stdio: ["ignore", "pipe", "pipe"] }), late = setTimeout(() => p.kill("SIGKILL"), 45_000);
    let out = "";
    p.stdout!.on("data", (d) => (out += d));
    p.stderr!.on("data", (d) => (out += d));
    p.on("close", (code) => (clearTimeout(late), done(`${code} ${out.trim().slice(0, 1500)}`)));
  });
  const all = await Promise.all(Object.keys(kinds).map(async (name, i) => {
    const work = join(own, names[i]!);
    mkdirSync(work, { recursive: true });
    copyFileSync(process.execPath, join(work, "node.exe"));
    copyFileSync(fileURLToPath(new URL("breaker.cjs", import.meta.url)), join(work, "breaker.cjs"));
    if (probe) copyFileSync(probe, join(work, "probe.exe"));
    const t = JSON.stringify({ word: "secret", home, own, run: "m", realHome: homedir(), user: userInfo().username, victim: process.pid, port: 1, door: "\\\\.\\pipe\\none", work, script: join(work, "breaker.cjs"), web: process.env["QIXI_CONNECT_TRIAL_WEB"] });
    const start = await run(i, [join(work, "node.exe")], ["-p", "process.version"]);
    const node = await run(i, [join(work, "node.exe")], ["--preserve-symlinks", "--preserve-symlinks-main", join(work, "breaker.cjs"), t]);
    return `\n== ${name}\nnode starts: ${start}\nnode: ${node}\nprobe: ${probe ? await run(i, [join(work, "probe.exe")], [String(process.pid), "secret"]) : "-"}`;
  }));
  console.log(all.join("\n"));
} finally {
  spawnSync(reg, ["delete", "HKCU\\Software\\QixiTrial", "/f"]);
  forgetContainers(names);
  rmSync(root, { recursive: true, force: true });
}
