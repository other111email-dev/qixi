/**
 * On a server with several knowledge bases each one is brought to a newer format when somebody opens it (Q0111, 6.3), which may
 * be weeks after the update. So the update's backup is no way back for it: a copy of it is made just before (Q0119).
 */
import { execFile } from "node:child_process";
import { readdirSync, readFileSync, renameSync, rmSync, statfsSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { promisify } from "node:util";
import { KB_CONFIG_PATH, KB_SCHEMA_VERSION } from "@zhinu/kb";
import { folderBytes } from "./access/limits.ts";

/** Chosen: the copies from before the last two changes stay. */
const KEEP = 2;
const NAME = /^before-format-(\d+)\.tar\.gz$/;
const formatOf = (kb: string): number | undefined => {
  try {
    const v = (JSON.parse(readFileSync(join(kb, KB_CONFIG_PATH), "utf8")) as { kbSchemaVersion?: unknown }).kbSchemaVersion;
    return typeof v === "number" ? v : undefined;
  } catch {
    return undefined; // a new, empty one
  }
};

/**
 * Before a knowledge base in an older format is opened: `<into>/before-format-<n>.tar.gz`, which `qixi-server restore … --only <id>`
 * takes. Throws, in words for the person, when there is no room for it: then it isn't converted. `now`, `free`: for tests.
 */
export async function keepBeforeFormat(kb: string, into: string, o: { now?: number; free?: number } = {}): Promise<string | undefined> {
  const was = formatOf(kb);
  if (was === undefined || was >= (o.now ?? KB_SCHEMA_VERSION)) return undefined;
  const file = join(into, `before-format-${was}.tar.gz`), there = readdirSync(into);
  // A conversion that was cut off: the first copy is the whole one.
  if (there.includes(basename(file))) return undefined;
  const disk = statfsSync(into), free = o.free ?? disk.bavail * disk.bsize;
  if (free < (await folderBytes(kb)) * 1.1) throw new Error("This knowledge base has to be brought to this Qixi's format, and the server's disk has no room for a copy of it before that. Whoever runs this server has to make room");
  const part = `${file}.part`, folder = dirname(kb);
  try {
    // As in a server's backup: kbs/<id>/…
    await promisify(execFile)("tar", ["-C", dirname(folder), "-czf", part, join(basename(folder), basename(kb))], { env: { PATH: process.env["PATH"] ?? "/usr/bin:/bin" } });
    renameSync(part, file);
  } catch (e) {
    rmSync(part, { force: true });
    throw e;
  }
  const old = [...there.filter((n) => NAME.test(n)), basename(file)].sort((a, b) => Number(NAME.exec(b)![1]) - Number(NAME.exec(a)![1])).slice(KEEP);
  for (const n of old) rmSync(join(into, n), { force: true });
  return file;
}
