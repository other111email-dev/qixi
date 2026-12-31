/**
 * Whether the real Codex starts behind the wall on Windows (Qixi Q0480): only its version, its switches and its list of servers, which it says without a sign-in
 * and without asking its maker anything. Only on a machine of GitHub's that is thrown away. It comes from OpenAI's own release on GitHub, and is run only when it is
 * exactly the file named here. Ends with 1 where Qixi Connect couldn't use this Codex: one of the first three commands fails, or its switches aren't as they must be.
 * (`login status` ends with 1 by itself: it isn't signed in.)
 */
import { createHash } from "node:crypto";
import { copyFileSync, createReadStream, createWriteStream, mkdirSync, mkdtempSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { createZstdDecompress } from "node:zlib";
import { codexSettings, knownFault, wrongSwitches } from "../src/codex.ts";
import { agentEnv, runInWall } from "../src/run.ts";
import type { Place, Wall } from "../src/wall.ts";
import { forgetContainers, helperPath } from "../src/wall-windows.ts";

if (process.platform !== "win32" || process.env["GITHUB_ACTIONS"] !== "true" || process.env["QIXI_CONNECT_TRIAL"] !== "1") throw new Error("Only on GitHub's Windows machines");
const FROM = "https://github.com/openai/codex/releases/download/rust-v0.180.0", FILES = [
  { name: "codex.exe", at: "codex-x86_64-pc-windows-msvc.exe.zst", sum: "e2f5662231e4b0f829ca5beedcba3b5c015e78a26937fd903feab3cd590b7096", is: "1ced3037c27ab68bd7e53e7ef5801293fea743ec7474b6318d2788c8d0bbf9a2" },
  { name: "codex-code-mode-host.exe", at: "codex-code-mode-host-x86_64-pc-windows-msvc.exe.zst", sum: "f3aca50f18a4690eaa1538729f9d0c3604c2f790db206e5c54e822f5e789467d", is: "117cfe4509a3f0510c40962d47e8032203caf97e3406a9d516306e92118e8936" },
];
const root = realpathSync.native(mkdtempSync(join(tmpdir(), "zhinu-connect-"))), own = join(root, "data"), ai = join(own, "ai/codex");
const hashOf = async (file: string) => {
  const h = createHash("sha256");
  for await (const d of createReadStream(file)) h.update(d as Buffer);
  return h.digest("hex");
};
try {
  mkdirSync(join(root, "program"));
  copyFileSync(helperPath()!, join(root, "program/qixi-wall.exe"));
  for (const f of FILES) {
    const packed = join(root, f.at), to = join(root, f.name), r = await fetch(`${FROM}/${f.at}`);
    if (!r.ok || !r.body) throw new Error(`${f.at}: ${r.status}`);
    await pipeline(Readable.fromWeb(r.body as never), createWriteStream(packed));
    if ((await hashOf(packed)) !== f.sum) throw new Error(`${f.at} isn't the file that it should be`);
    await pipeline(createReadStream(packed), createZstdDecompress(), createWriteStream(to));
    if ((await hashOf(to)) !== f.is) throw new Error(`${f.name} isn't the file that it should be`);
    rmSync(packed);
  }
  // As elsewhere.ts lays them out, but with no sign-in.
  const at = (n: string) => join(ai, n), write = ["home", "person", "state"], read = ["nothing"];
  for (const n of [...write, ...read]) mkdirSync(at(n), { recursive: true });
  const place = (type: "read" | "write") => (n: string): Place => ({ type, from: at(n), at: at(n) }), person = at("person");
  const wall: Wall = { home: person, chdir: at("nothing"), places: [...read.map(place("read")), ...write.map(place("write"))], elsewhere: { who: "codex", own, programs: [join(root, "codex-code-mode-host.exe")] } };
  const env = { ...agentEnv(person, { USERPROFILE: person, APPDATA: person, LOCALAPPDATA: person, TEMP: person, TMP: person }), CODEX_HOME: at("home"), CODEX_SQLITE_HOME: at("state") };
  const said: string[] = [], failed: string[] = [];
  for (const args of [["--version"], [...codexSettings(), "features", "list"], [...codexSettings(), "mcp", "list", "--json"], [...codexSettings(), "login", "status"]]) {
    const out: string[] = [], from = Date.now();
    const e = await runInWall({ wall, env, command: [join(root, "codex.exe"), ...args], ms: 60_000, line: (l) => void out.push(l) });
    said.push(out.join("\n"));
    if (said.length <= 3 && !(e.why === "exit" && e.code === 0)) failed.push(`codex ${args.slice(-2).join(" ")}: ${knownFault(e.err) ?? `${e.why}, ${e.code}`}`);
    console.log(`\n== codex ${args.slice(-2).join(" ")}: ${e.why}, ${e.code}, ${Date.now() - from} ms\n${out.join("\n")}\n${e.err}`);
  }
  // Its helper by itself, only that it starts at all.
  const host = await runInWall({ wall: { ...wall, elsewhere: { who: "codex", own } }, env, command: [join(root, "codex-code-mode-host.exe"), "--help"], ms: 60_000 });
  console.log(`\n== codex-code-mode-host --help: ${host.why}, ${host.code}\n${host.out}\n${host.err}`);
  const wrong = failed.length ? undefined : wrongSwitches(said[1]!, said[2]!, false, "0.180.0");
  if (wrong) failed.push(wrong);
  console.log(failed.length ? `\nQixi Connect can't use this Codex here:\n${failed.join("\n")}` : "\nIts switches, as Qixi Connect judges them before it uses a Codex: as they must be");
  if (failed.length) process.exitCode = 1;
} finally {
  forgetContainers(["codex"]);
  rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 500 });
}
