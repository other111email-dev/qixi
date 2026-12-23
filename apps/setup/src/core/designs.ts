/**
 * Where the person's designs go (Zhinü D0525, batch 43 a2: "Setup asks where designs go"). The Install page offers a
 * folder and the install click keeps the answer in Qixi's own kb.json, so the first request from an AI app works
 * without opening Qixi first (before, the Qixi its bridge started stopped at a question; Qixi Q0051 point 8).
 *
 * The finding rule is Qixi's (packages/server/src/workspace.ts `kbChoice`, copied because Setup ships without the
 * server; designs.test.ts checks that both agree): $ZHINU_KB, kb.json (workspace.json before D0467), `Desktop/Qixi`
 * holding a `_kb` folder, the old `Desktop/Zhinu Designs`, then `Documents/Qixi`. A folder already chosen is never
 * changed here, whatever the install (upgrade, downgrade, reinstall).
 */
import { accessSync, constants, existsSync, mkdirSync, mkdtempSync, readdirSync, realpathSync, rmdirSync, statSync } from "node:fs";
import { backupFile, isInside, readJson, writeAtomic } from "./files.ts";
import { installPaths, pathFor, qixiConfigDir, type SetupEnv, setupStateDir } from "./platform.ts";

const KB_NAME = "Qixi";
const OLD_KB_NAME = "Zhinu Designs";

export interface KbInfo {
  dir?: string;
  kbSchemaVersion?: number;
  backups?: string;
}

export interface DesignsOption {
  dir: string;
  /** `existing`: a folder of designs already there; `new`: the suggested new one; `picked`: the person's own choice. */
  kind: "existing" | "new" | "picked";
}

export interface DesignsChoice {
  /** The folder already chosen ($ZHINU_KB or Qixi's setting): kept, nothing is asked or written. */
  chosen?: string;
  /** What the Install page offers when nothing is chosen yet; the first is the suggestion. */
  options: DesignsOption[];
}

const settingFile = (e: SetupEnv) => pathFor(e).join(qixiConfigDir(e), "kb.json");
const hasKb = (e: SetupEnv, dir: string) => existsSync(pathFor(e).join(dir, "_kb"));

export function designsChoice(e: SetupEnv, picked?: string): DesignsChoice {
  const p = pathFor(e);
  const desktop = p.join(e.home, "Desktop"), docs = p.join(e.home, "Documents");
  const base = existsSync(desktop) ? desktop : e.home;
  const qixi = p.join(base, KB_NAME), old = p.join(base, OLD_KB_NAME);
  const fresh = p.join(existsSync(docs) ? docs : e.home, KB_NAME);
  const file = existsSync(settingFile(e)) ? settingFile(e) : p.join(qixiConfigDir(e), "workspace.json");
  const named = readJson<{ path?: unknown }>(file)?.path;
  let chosen = e.env.ZHINU_KB || e.env.ZHINU_WORKSPACE || (typeof named === "string" && named ? named.replace(/^~(?=$|[\\/])/, () => e.home) : undefined);
  // The Desktop was tidied (Q0004): Qixi follows this setting to the new folder at its next start.
  if (chosen?.replace(/[\\/]+$/, "") === old && !existsSync(old) && hasKb(e, qixi)) chosen = qixi;
  const options: DesignsOption[] = [];
  const add = (dir: string, kind: DesignsOption["kind"]) => {
    if (!options.some((o) => o.dir === dir)) options.push({ dir, kind });
  };
  if (hasKb(e, qixi)) add(qixi, "existing");
  if (existsSync(old)) add(old, "existing");
  add(fresh, hasKb(e, fresh) ? "existing" : "new");
  if (picked) add(picked, "picked");
  return { ...(chosen ? { chosen } : {}), options };
}

export function kbInfo(e: SetupEnv, dir: string): KbInfo {
  const p = pathFor(e);
  const v = readJson<{ kbSchemaVersion?: number }>(p.join(dir, "_kb", "kb.json"))?.kbSchemaVersion;
  return { dir, ...(typeof v === "number" ? { kbSchemaVersion: v } : {}), backups: p.join(dir, "_kb", "local", "backups") };
}

/** The person's knowledge base as Qixi would find it now; empty when there is none yet. Only read. */
export function findKb(e: SetupEnv): KbInfo {
  const c = designsChoice(e);
  const dir = c.chosen ?? c.options.find((o) => o.kind === "existing")?.dir;
  return dir ? kbInfo(e, dir) : {};
}

const entries = (dir: string): string[] | undefined => {
  try {
    return readdirSync(dir).filter((n) => n !== ".DS_Store" && n !== "desktop.ini");
  } catch {
    return undefined; // not there, or not a folder we can read
  }
};

/**
 * The folder to use for the one the person picked. An empty folder or one that already holds designs is used as it is;
 * in any other (Documents, a drive) Qixi gets a `Qixi` folder of its own, so its folders don't mix with other files.
 * Refused: Setup's and Qixi's own folders (an upgrade replaces the app; uninstall can trash the settings), a folder
 * inside other designs, and one that can't be written.
 */
export function pickedDesigns(e: SetupEnv, folder: string): { dir: string } | { error: string } {
  const p = pathFor(e);
  // Where a folder really is, links followed; one that isn't there yet: in the real place of the nearest folder that is.
  // Windows and macOS disks don't tell capitals apart, so neither does the comparison there.
  const real = (d: string): string => {
    try {
      const r = realpathSync(d);
      return e.platform === "linux" ? r : r.toLowerCase();
    } catch {
      const up = p.dirname(d), last = e.platform === "linux" ? p.basename(d) : p.basename(d).toLowerCase();
      return up === d ? d : p.join(real(up), last);
    }
  };
  const ownFolders = () => {
    const paths = installPaths(e);
    return [paths.root, paths.appDir, qixiConfigDir(e), setupStateDir(e)].map(real);
  };
  /** Why designs don't belong in this folder, if they don't. */
  const wrongPlace = (d: string): { error: string } | undefined => {
    const at = real(d);
    if (ownFolders().some((own) => at === own || isInside(own, at))) return { error: `${d} belongs to Qixi's own program or settings, which an upgrade or uninstall replaces. Pick another folder for your designs.` };
    for (let up = p.dirname(d); up !== p.dirname(up); up = p.dirname(up)) if (hasKb(e, up)) return { error: `${d} is inside your Qixi designs in ${up}. Pick ${up} itself, or a folder outside it.` };
    return undefined;
  };
  /** The folder to use, or why not (the install click tries it for real: Windows' rights don't show here). */
  const use = (d: string): { dir: string } | { error: string } => {
    const wrong = wrongPlace(d), at = existsSync(d) ? d : p.dirname(d);
    if (wrong) return wrong;
    try {
      accessSync(at, constants.W_OK);
    } catch {
      return { error: `Qixi can't write in ${at}. Pick a folder you can change.` };
    }
    return { dir: d };
  };
  if (!existsSync(folder) || !statSync(folder).isDirectory()) return { error: `${folder} isn't a folder.` };
  const wrong = wrongPlace(folder);
  if (wrong) return wrong;
  const usable = (d: string) => hasKb(e, d) || p.basename(d) === OLD_KB_NAME || entries(d)?.length === 0;
  if (usable(folder)) return use(folder);
  const inside = p.join(folder, KB_NAME);
  if (existsSync(inside) && !usable(inside)) return { error: `${inside} is already there and holds other files. Pick an empty folder, or one with your Qixi designs.` };
  // The Qixi folder may be Setup's own (Windows: `Programs` picked, and Setup installs to `Programs\Qixi`).
  return use(inside);
}

/** Does this folder hold files that aren't a knowledge base (said on the Install page before the click)? */
export const holdsOtherFiles = (e: SetupEnv, dir: string) => !hasKb(e, dir) && (entries(dir)?.length ?? 0) > 0;

/**
 * Keep the choice where Qixi reads it (kb.json, as workspace.ts `rememberKb` writes it) and make the folder, so a
 * place that can't be written is found now and not at the first start. Throws when either can't be written.
 */
export function rememberDesigns(e: SetupEnv, dir: string, now = new Date()): void {
  mkdirSync(dir, { recursive: true });
  // Making a folder that is there already says nothing about writing in it, so a folder is made in it and removed.
  rmdirSync(mkdtempSync(pathFor(e).join(dir, ".qixi-setup-")));
  const file = settingFile(e);
  backupFile(file, pathFor(e).join(setupStateDir(e), "backups", "qixi"), now); // only an unreadable one gets here
  writeAtomic(file, `${JSON.stringify({ path: dir, chosen: now.toISOString(), note: "The knowledge base folder (Zhinü D0459). Change it here; Zhinü never moves the folder." }, null, 2)}\n`);
}
