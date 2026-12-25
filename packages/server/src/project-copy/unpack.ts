/**
 * Opening a project file (Qixi Q0063): checked, then unpacked into a folder of its own that is a small knowledge base,
 * and brought to this Qixi's format there. Nothing here writes to the person's knowledge base.
 */
import { existsSync } from "node:fs";
import { mkdir, statfs, writeFile } from "node:fs/promises";
import { basename, dirname, join } from "node:path";
import { PROJECT_COPY_FORMAT, PROJECT_COPY_KB_MIN, PROJECT_COPY_LIMITS, PROJECT_COPY_MANIFEST, PROJECT_COPY_SCHEMA_VERSION, type ProjectCopyManifest, SCHEMA_VERSION } from "@zhinu/core";
import { CHAT_DIR, DERIVED_DIR, KB_CONFIG_PATH, KB_SCHEMA_VERSION, newKbFiles, TECHNOLOGIES_DIR } from "@zhinu/kb";
import { cellIndex, invalidateCellIndex, isSafeFolderName } from "@zhinu/kb-host";
import { ArchiveReader, refuseFile, sha256 } from "./archive.ts";
import { isCameInMark } from "../came-in.ts";
import { isAgentText, tooMuchText, walk } from "./files.ts";
import { migrateFolder } from "./migrate.ts";

export interface Unpacked {
  /** The small knowledge base it is in. */
  kb: string;
  manifest: ProjectCopyManifest;
  /** Files unpacked, and their size. */
  files: number;
  bytes: number;
  warnings: string[];
}

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
/** Somebody else's words, for showing: one line, no control characters, not endless. */
export const plainWords = (v: unknown, most = 200): string =>
  // eslint-disable-next-line no-control-regex
  typeof v === "string" ? v.replace(/[\u0000-\u001f\u007f-\u009f\u200e\u200f\u202a-\u202e\u2066-\u2069]+/g, " ").trim().slice(0, most) : "";

const NEWER = "it was made by a newer Qixi than this one. Update this Qixi, then take it in again";

export function readManifest(text: string): ProjectCopyManifest {
  let v: unknown;
  try {
    v = JSON.parse(text);
  } catch {
    return refuseFile("it isn't a Qixi project file");
  }
  if (!isObj(v) || v["format"] !== PROJECT_COPY_FORMAT) return refuseFile("it isn't a Qixi project file");
  const version = (k: string, min = 1) => {
    const n = v[k];
    return typeof n === "number" && Number.isInteger(n) && n >= min ? n : refuseFile("its description can't be read");
  };
  if (version("kbSchemaVersion") < PROJECT_COPY_KB_MIN) return refuseFile("it says it is from a Qixi older than any that can make such a file, so something is wrong with it");
  if (version("schemaVersion") > PROJECT_COPY_SCHEMA_VERSION || version("kbSchemaVersion") > KB_SCHEMA_VERSION || version("designSchemaVersion") > SCHEMA_VERSION) return refuseFile(NEWER);
  const p = v["project"], files = v["files"];
  if (!isObj(p) || typeof p["folder"] !== "string" || !isSafeFolderName(p["folder"]) || !isObj(files)) return refuseFile("its description can't be read");
  const checked: ProjectCopyManifest["files"] = Object.create(null) as ProjectCopyManifest["files"];
  for (const [path, f] of Object.entries(files)) {
    if (!isObj(f) || typeof f["sha256"] !== "string" || !/^[0-9a-f]{64}$/.test(f["sha256"]) || typeof f["size"] !== "number") return refuseFile("its description can't be read");
    checked[path] = { sha256: f["sha256"], size: f["size"] };
  }
  const steps = isObj(v["kbSteps"]) ? Object.fromEntries(Object.entries(v["kbSteps"]).filter((e): e is [string, string[]] => /^kbV\d+Steps$/.test(e[0]) && Array.isArray(e[1])).map(([k, l]) => [k, l.map((s) => plainWords(s, 80)).slice(0, 50)])) : {};
  return {
    format: PROJECT_COPY_FORMAT, schemaVersion: version("schemaVersion"), kbSchemaVersion: version("kbSchemaVersion"), kbSteps: steps, designSchemaVersion: version("designSchemaVersion"),
    project: { folder: p["folder"], id: plainWords(p["id"]) || `project-${p["folder"]}`, title: plainWords(p["title"]) || p["folder"] },
    sentBy: plainWords(v["sentBy"], 100) || "someone who isn't named", sentAt: plainWords(v["sentAt"], 40),
    leftOut: (Array.isArray(v["leftOut"]) ? v["leftOut"] : []).slice(0, 30).map((s) => plainWords(s, 600)).filter(Boolean), files: checked,
  };
}

/** Whether a path in the file is somewhere a project file may have one. */
function allowed(path: string, project: string): boolean {
  const s = path.split("/");
  if (s.includes(DERIVED_DIR)) return false;
  switch (s[0]) {
    case "projects":
      return s[1] === project && s.length > 2;
    case "libraries":
    case TECHNOLOGIES_DIR:
      return s.length > 2 && isSafeFolderName(s[1]!);
    case CHAT_DIR:
      return path === `${CHAT_DIR}/index.json` || (s.length > 2 && s[1] !== "trash");
    default:
      return false;
  }
}

/** Free space that must stay after unpacking. A choice: room for the server to go on saving. */
const KEEP_FREE = 256 * 1024 * 1024;

export async function unpackProject(file: string, into: string, stopped: () => boolean = () => false): Promise<Unpacked> {
  const warnings: string[] = [];
  const zip = await ArchiveReader.open(file);
  let manifest: ProjectCopyManifest, bytes = 0, files = 0;
  try {
    const first = zip.entries.find((e) => e.name === PROJECT_COPY_MANIFEST);
    if (!first) return refuseFile("it isn't a Qixi project file");
    if (first.size > PROJECT_COPY_LIMITS.manifestBytes) return refuseFile("its description is too large");
    manifest = readManifest((await zip.read(first)).toString("utf8"));
    const rest = zip.entries.filter((e) => e !== first);
    for (const e of rest) {
      const path = e.name.startsWith("kb/") ? e.name.slice(3) : "", said = Object.hasOwn(manifest.files, path) ? manifest.files[path] : undefined;
      if (!path || !allowed(path, manifest.project.folder)) return refuseFile(`it has a file outside the project (${JSON.stringify(e.name.slice(0, 120))})`);
      if (!said || said.size !== e.size) return refuseFile(`it has a file its description doesn't list (${JSON.stringify(e.name.slice(0, 120))})`);
      bytes += e.size;
    }
    if (rest.length !== Object.keys(manifest.files).length) return refuseFile("files its description lists aren't in it");
    const disk = await statfs(dirname(into));
    // Twice: once unpacked, once more while an older format is brought up to date.
    if (disk.bavail * disk.bsize < 2 * bytes + KEEP_FREE) return refuseFile("there isn't enough free disk space for it here");

    // The folders' own files (newKbFiles) say nothing of the person's; an older version runs the steps it hasn't had.
    const old = manifest.kbSchemaVersion < KB_SCHEMA_VERSION;
    for (const [p, text] of Object.entries(newKbFiles("arriving"))) {
      if (old && p !== KB_CONFIG_PATH) continue;
      await mkdir(dirname(join(into, p)), { recursive: true });
      await writeFile(join(into, p), old ? `${JSON.stringify({ ...manifest.kbSteps, format: "zhinu-kb", kbSchemaVersion: manifest.kbSchemaVersion, name: "arriving" }, null, 2)}\n` : text);
    }
    let agentText = 0;
    const spent = { parts: 0, heads: 0 };
    for (const e of rest) {
      if (stopped()) return refuseFile("you stopped it");
      const path = e.name.slice(3), data = await zip.read(e);
      if ((await sha256(data)) !== manifest.files[path]!.sha256) return refuseFile("a file in it isn't what its description says (copy it over again)");
      const much = tooMuchText(path, data, spent);
      if (much) return refuseFile(`${plainWords(path)} can't be read safely: ${much}`);
      if (isCameInMark(path)) continue; // the sender's own Qixi's; this one makes its own
      if (isAgentText(basename(path))) {
        agentText++;
        continue;
      }
      const to = join(into, path);
      await mkdir(dirname(to), { recursive: true });
      // wx: never through or over something that is there.
      await writeFile(to, data, { flag: "wx", mode: 0o644 });
      files++;
    }
    if (agentText) warnings.push(`${agentText} file${agentText === 1 ? "" : "s"} with instructions for AI agents ${agentText === 1 ? "is" : "are"} left out: an agent here would follow them`);
    if (old) {
      try {
        migrateFolder(into, manifest.kbSchemaVersion);
      } catch (e) {
        return refuseFile(`it is from an older Qixi, and couldn't be brought up to date (${plainWords((e as Error).message)})`);
      }
      warnings.push("Made by an older Qixi: brought up to date before it was compared");
    }
  } finally {
    await zip.close();
  }
  invalidateCellIndex(into);
  const ids = new Map<string, string>();
  for (const c of cellIndex(into)) {
    if (!plainWords(c.id) || plainWords(c.id) !== c.id) return refuseFile(`${c.dir} has no usable id`);
    if (ids.has(c.id)) return refuseFile(`${ids.get(c.id)} and ${c.dir} say they are the same cell`);
    ids.set(c.id, c.dir);
  }
  if (!existsSync(join(into, "projects", manifest.project.folder))) return refuseFile("there is no project in it");
  // A migration only makes plain files; looked at again all the same before anything is taken from here.
  if ((await walk(into, "projects")).links.length) return refuseFile("it has something that isn't a plain file");
  return { kb: into, manifest, files, bytes, warnings };
}

