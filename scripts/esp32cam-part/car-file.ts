/**
 * The toy car with its built program as a project's file (.qixi) for a Qixi that has no compiler for the ESP32 (Q0160):
 * made in a throwaway knowledge base, then looked through for anything of this computer.
 * ARDUINO_PACKAGES=… node scripts/esp32cam-part/car-file.ts <folder for the file> <model id>
 */
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { homedir, hostname, networkInterfaces, tmpdir, userInfo } from "node:os";
import { join, resolve } from "node:path";
import { type Actor, connectSession, PROJECT_COPY_MANIFEST } from "../../packages/core/src/index.ts";

const [to, model] = process.argv.slice(2);
if (!to || !model) throw new Error("Give the folder for the file, and the model id of who makes it");
const REPO = join(import.meta.dirname, "../.."), tmp = mkdtempSync(join(tmpdir(), "qixi-car-")), out = resolve(to), at = join(tmp, "kb"), name = "esp32cam-car";
mkdirSync(at);
mkdirSync(out, { recursive: true });
process.env["ZHINU_KB"] = at;
process.env["ZHINU_CONFIG_DIR"] = join(tmp, "config");
process.env["ZHINU_AGENT_EDITS"] = "auto";
const { serve } = await import("../../packages/server/src/index.ts");
const { unpackProject } = await import("../../packages/server/src/project-copy/unpack.ts");
const { ArchiveReader } = await import("../../packages/server/src/project-copy/archive.ts");
const http = await serve(0, { fixtures: join(REPO, "fixtures/kicad") });
const me: Actor = { kind: "agent", id: model, model, provider: "anthropic" };
const c = await connectSession(`ws://127.0.0.1:${(http.address() as AddressInfo).port}/rpc`, me, WebSocket as never);
try {
  await c.call("cell.open", { id: "fixture/esp32cam_drive" });
  const { project } = (await c.call("state.get", {}))!;
  const cell = (await c.call("cell.importProject", { name: "ESP32-CAM car", project, ref: "fixtures/kicad/esp32cam_drive" })).designId;
  await c.call("cell.open", { id: cell });
  await c.call("code.write", { program: name, title: "ESP32-CAM car", ref: "A1", main: `${name}.ino`, files: { [`${name}.ino`]: readFileSync(join(REPO, `fixtures/firmware/${name}.ino`), "utf8") } });
  const built = await c.call("code.build", { program: name });
  if (built.buildState !== "current") throw new Error(`Not built: ${JSON.stringify(built.code.build?.problems)}`);
  const folder = (await c.call("projects.list", {})).find((p) => cell.startsWith(`${p.folder}/`) || cell === p.folder)?.folder ?? (await c.call("projects.list", {}))[0]!.folder;
  const made = await c.call("project.copy.make", { project: folder, folder: out });
  console.log(`${made.path}: ${made.bytes} bytes, ${made.cells} cell(s)\nleft out: ${made.leftOut.join("; ")}`);

  // Every byte of every file in it with their names, and the file's own description, as one-byte and as two-byte characters.
  const un = join(tmp, "un");
  await unpackProject(made.path!, un);
  const zip = await ArchiveReader.open(made.path!);
  writeFileSync(join(un, PROJECT_COPY_MANIFEST), await zip.read(zip.entries.find((e) => e.name === PROJECT_COPY_MANIFEST)!));
  await zip.close();
  const words = new Set([homedir(), hostname(), tmp, tmpdir(), REPO, "qixi-src", ".arduino15", ".cache", "/home/", "/Users/", "/tmp/", ...Object.values(networkInterfaces()).flat().flatMap((n) => (n && !n.internal ? [n.address, n.mac] : []))]);
  // Names of people (CAR_NAMES=a,b and the account here) are short: only as a word of their own in readable text, or three bytes of machine code are one.
  const names = [userInfo().username, ...(process.env["CAR_NAMES"] ?? "").split(",")].filter(Boolean).map((n) => new RegExp(`(?<![a-z0-9])${n.toLowerCase().replace(/\W/g, "\\$&")}(?![a-z0-9])`));
  let found = 0, files = 0;
  for (const e of readdirSync(un, { recursive: true, withFileTypes: true })) {
    if (!e.isFile()) continue;
    files++;
    const p = join(e.parentPath, e.name), rel = p.slice(un.length + 1), b = readFileSync(p), text = `${rel}\n${b.toString("latin1")}`.toLowerCase();
    console.log(`  ${rel} (${b.length})`);
    for (const w of words) for (const s of [w.toLowerCase(), [...w.toLowerCase()].join("\0")]) for (let i = text.indexOf(s); i >= 0; i = text.indexOf(s, i + 1)) {
      if (++found <= 40) console.log(`    FOUND ${JSON.stringify(w)}: ${JSON.stringify(text.slice(Math.max(0, i - 40), i + 80))}`);
    }
    for (const line of text.match(/[\x20-\x7e]{8,}/g) ?? []) for (const n of names) if (n.test(line) && ++found <= 40) console.log(`    FOUND a name: ${JSON.stringify(line.slice(0, 120))}`);
    for (const m of new Set([...text.matchAll(/[\w.-]*\/[\w.+/-]{12,}/g)].map((m) => m[0]))) if (/\.(bin|elf)$/.test(rel) && process.env["CAR_PATHS"]) console.log(`      ${m}`);
  }
  console.log(found ? `${found} trace(s) of this computer` : `nothing of this computer in ${files} files, looked for ${words.size} words and ${names.length} names`);
  if (found) process.exitCode = 1;
} finally {
  c.close();
  http.close();
  rmSync(tmp, { recursive: true, force: true });
}
setTimeout(() => process.exit(), 500).unref();
