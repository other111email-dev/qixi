/**
 * Text files of the open cell that someone writes by hand (batch 46 item 15, D0534): its notes (.md, .txt) and its
 * Verilog. What isn't one of those is refused by default, with the reason in words: a cell's records carry who said and
 * checked what, so they are only changed through their own commands. A program's sources are handlers.ts's `code.write`.
 */
import { createHash } from "node:crypto";
import { chmodSync, lstatSync, readdirSync, readFileSync } from "node:fs";
import { basename, dirname, join, relative } from "node:path";
import { type Actor, type HistoryBatch, type TextEditMethods, type TextFile, VERILOG_DIR, VERILOG_MAX_BYTES, verilogNameOk, type Written } from "@zhinu/core";
import { appendHistoryFile, isInside } from "@zhinu/kb-host";
import { rawFrontMatter, readHistory } from "@zhinu/kb";
import { isAgentRules, RULES_ARE_OWNERS } from "@zhinu/kb-host";
import { itemDir } from "../workspace.ts";
import { simViewDir } from "../sim/view.ts";
import { codeDir, notLinked, programLog, programNames, sourceNameOk, writeFileWhole } from "./programs.ts";

/** Largest text changed here; the same as a program's source. */
const NOTE_MAX = 512 * 1024;
const OP = "file.write";
/** How much of a cell's history is given with `query.history`: the newest of each kind. */
const NEWEST = 200;

/** What a write names: the file exactly as it was read. */
export const textHash = (bytes: string | Uint8Array): string => createHash("sha256").update(bytes).digest("hex");

/** A file's text, or why it isn't one that can be written back unchanged. */
export function textOf(bytes: Uint8Array): { text: string; not?: string } {
  if (bytes.includes(0)) return { text: "", not: "This isn't a text file" };
  try {
    return { text: new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(bytes) };
  } catch {
    return { text: Buffer.from(bytes).toString("utf8"), not: "This file isn't in UTF-8, so saving it here would change letters nobody touched" };
  }
}

/** Refuses what can't be a text file's content; `max` in bytes, as the file will have. */
export function checkText(name: string, text: unknown, max: number): asserts text is string {
  if (typeof text !== "string") throw new Error(`${name} has no text`);
  if (text.includes("\0")) throw new Error(`What was given for ${name} isn't text`);
  if (Buffer.byteLength(text) > max) throw new Error(`${name} is over ${max / 1024} KB`);
}

export interface TextHost {
  kb(): string | undefined;
  /** The open cell's id. */
  cell(): string | undefined;
  /** The open cell's schematic view, if it has a folder. */
  folder(): string | undefined;
  /** A path as the page names it, inside its root. */
  path(root: "design" | "kb" | "workspace", path: string): string;
  /** The one asking may change designs; is an owner. */
  edits(c: { actor: Actor }): boolean;
  owner(c: { actor: Actor }): boolean;
  /** Something may still be kept in memory: on disk with it. */
  flush(): void;
  changed(): void;
  simChanged(): void;
}

/** Folders whose files Qixi makes, and makes again. */
const MADE = new Set(["build", "derived", "exports", "export", "outputs", "output", "fab", "runs", "trash", "backups"]);
/** A plain name: no drive, stream or hidden file, and nothing Windows would read as another name. */
const plain = (s: string) => /^[\p{L}\p{N}_][\p{L}\p{N}_ .+()&,=@-]*$/u.test(s) && !/[. ]$/.test(s);

/** A Markdown file's front matter holds ids, and who made and checked a record: no text editor changes it (`was` undefined: a new file). */
export function checkFront(name: string, was: string | undefined, is: string): void {
  if (/\.md$/i.test(name) && rawFrontMatter(is) !== rawFrontMatter(was ?? "")) throw new Error(`The lines between the two --- at the top of ${name} are Qixi's (its id, and who made and checked it): they can't be added or changed here`);
}

/**
 * Writes a cell's file with its line in the cell's history (Q0011), or neither: `write` puts the new text there,
 * `back` the old one when the line can't be kept.
 */
export function writeLogged(cell: string, line: { file: string; text: string; by: Actor; why?: string | undefined }, write: () => void, back: () => void): void {
  const at = new Date().toISOString(), why = line.why?.trim().slice(0, 1000), dir = join(cell, "history");
  notLinked(dir, join(dir, `${at.slice(0, 7)}.jsonl`));
  write();
  try {
    appendHistoryFile(dir, { at, by: line.by, op: OP, file: line.file, hash: textHash(line.text), ...(why ? { why } : {}) }, at);
  } catch (e) {
    back();
    throw new Error(`${basename(line.file)} wasn't changed: who changed it couldn't be written in the cell's history (${(e as Error).message})`);
  }
}

interface Rule { readOnly?: string; note?: string; max: number; verilog?: boolean }

/** What may be done with a file, by its path in the cell (with "/"). */
export function ruleOf(rel: string, verilogDir: string): Rule {
  const no = (readOnly: string): Rule => ({ readOnly, max: NOTE_MAX });
  const parts = rel.split("/"), low = parts.map((p) => p.toLowerCase()), name = parts.at(-1)!;
  if (!parts.every(plain) || low.some((p) => p === "chat" || p === "_kb" || p === "ownership.md")) return no("Hidden files and Qixi's own settings aren't changed here");
  if (low[0] === "views" && low[1] === "code") {
    if (low[3] === "build") return no("The last build made this file, and the next one writes it again: change the program's source and build");
    if (parts.length === 4 && sourceNameOk(name)) return no("This is a program's source: change it in the Code window, which keeps its breakpoints and its build in step");
    return no("Qixi keeps this file for the Code window");
  }
  if (low[0] === "production") return no("This belongs to the records of what was built, which keep who did and checked what: change it in the unit's own window");
  if (low[0] === "knowledge") return no("This belongs to the cell's knowledge, which keeps every version and who checked it: change it in Knowledge");
  if (low.includes("history") || low.slice(0, -1).some((p) => MADE.has(p))) return no("Qixi made this file and may write it again: a change here would be lost");
  if (low.at(-1) === "circuit.cir") return no("Qixi makes this netlist from the schematic and writes it again when that changes: change the schematic");
  if (dirname(rel) === verilogDir && verilogNameOk(name)) return { max: VERILOG_MAX_BYTES, verilog: true, note: "Verilog runs on this computer only after a person allows its exact text: once it is changed, Qixi asks again" };
  if (/\.(md|txt)$/i.test(name)) return { max: NOTE_MAX };
  return no("Notes (.md, .txt), a program's source and Verilog can be changed as text. Qixi keeps this file itself: change it in its own window");
}

export type TextHandlers = { [M in keyof TextEditMethods]: (p: TextEditMethods[M]["params"], client: { actor: Actor }) => TextEditMethods[M]["result"] };

export function textHandlers(host: TextHost): TextHandlers {
  /** The file asked for, read, and what may be done with it. Everything here is without a wait, so nothing comes between a check and its write. */
  const open = (p: { root: "design" | "kb" | "workspace"; path: string }, client: { actor: Actor }): TextFile & { full: string; cell: string; rel: string; rule: Rule; mode: number } => {
    if (!["design", "kb", "workspace"].includes(p.root) || typeof p.path !== "string") throw new Error('Name the file by its root ("design" or "kb") and path');
    const kb = host.kb(), folder = host.folder(), full = host.path(p.root, p.path);
    host.flush();
    const cell = folder && itemDir(folder);
    const inCell = !!cell && isInside(full, cell);
    if (kb && isInside(full, kb)) {
      // No link on the way: it could lead out of the knowledge base, or to a file this rule doesn't know by name.
      let at = kb;
      for (const part of relative(kb, full).split(/[\\/]/)) notLinked((at = join(at, part)));
    }
    const s = lstatSync(full, { throwIfNoEntry: false });
    if (!s?.isFile()) throw new Error(`No file ${p.path}`);
    if (s.size > 30 * 1024 * 1024) throw new Error("File too large to show");
    const rel = inCell ? relative(cell, full).split(/[\\/]/).join("/") : "";
    const rule: Rule = inCell
      ? ruleOf(rel, relative(cell, join(simViewDir(folder), VERILOG_DIR)).split(/[\\/]/).join("/"))
      : { readOnly: "Files are changed in the cell they belong to: open that cell first", max: NOTE_MAX };
    const bytes = readFileSync(full), { text, not } = textOf(bytes), hash = textHash(bytes);
    const library = kb && !/^projects[\\/]/.test(relative(kb, full));
    const readOnly = rule.readOnly ?? not
      ?? (bytes.length > rule.max ? `This file is over ${rule.max / 1024} KB, too big to change here` : undefined)
      ?? (!host.edits(client) ? "You can look at this Qixi's files, not change them" : undefined)
      ?? (isAgentRules(full) && !host.owner(client) ? RULES_ARE_OWNERS : undefined)
      ?? ((library || rule.verilog) && !host.owner(client) ? (rule.verilog ? "Verilog is a program on the computer Qixi runs on: only the owner of this Qixi changes it" : "Only the owner of this Qixi changes library cells") : undefined);
    const last = inCell ? fileHistory(cell).reverse().find((e) => e.file === rel) : undefined;
    const written: Written | undefined = last && { by: last.by, at: last.at, ...(last.why ? { why: last.why } : {}), ...(last.hash === hash ? {} : { since: true }) };
    return { text, hash, ...(readOnly ? { readOnly } : rule.note ? { note: rule.note } : {}), ...(written ? { written } : {}), full, cell: cell ?? "", rel, rule, mode: s.mode & 0o777 };
  };
  const answer = ({ text, hash, readOnly, note, written }: TextFile): TextFile => ({ text, hash, ...(readOnly ? { readOnly } : {}), ...(note ? { note } : {}), ...(written ? { written } : {}) });
  return {
    "files.text": (p, client) => answer(open(p, client)),
    "files.write": (p, client) => {
      if (p.cell !== undefined && p.cell !== host.cell()) throw new Error("Another cell is open now: nothing was written. Open the file's cell, then save");
      const f = open(p, client), name = basename(f.rel || p.path);
      if (f.readOnly) throw new Error(`${name} wasn't changed. ${f.readOnly}`);
      checkText(name, p.text, f.rule.max);
      if (typeof p.baseHash !== "string" || !p.baseHash) throw new Error(`Say which text of ${name} you read (baseHash, from files.text)`);
      if (p.baseHash !== f.hash) throw new Error(`${name} was changed since you read it: read it again, then write`);
      checkFront(name, f.text, p.text);
      if (p.text !== f.text) {
        const put = (text: string) => {
          writeFileWhole(f.full, text);
          if (process.platform !== "win32") chmodSync(f.full, f.mode);
        };
        writeLogged(f.cell, { file: f.rel, text: p.text, by: client.actor, why: p.why }, () => put(p.text), () => put(f.text));
        host.changed();
        if (f.rule.verilog) host.simChanged();
      }
      return answer(open(p, client));
    },
  };
}

interface FileLine { at: string; by: Actor; file: string; hash: string; why?: string }

/** Who changed which text file of a cell by hand, oldest first (`<cell>/history/YYYY-MM.jsonl`, Q0011's lines). */
function fileHistory(cell: string): FileLine[] {
  const dir = join(cell, "history"), texts: string[] = [];
  try {
    notLinked(dir);
    for (const f of readdirSync(dir).filter((n) => /^\d{4}-\d\d\.jsonl$/.test(n)).sort().slice(-24)) if (lstatSync(join(dir, f)).isFile()) texts.push(readFileSync(join(dir, f), "utf8"));
  } catch {
    // No history yet, or a folder that isn't Qixi's.
  }
  return (readHistory(texts).entries as unknown as (FileLine & { op?: string })[])
    .filter((e) => e.op === OP && typeof e.at === "string" && typeof e.file === "string" && !!e.by && typeof e.by === "object")
    .sort((a, b) => a.at.localeCompare(b.at));
}

/** The cell's text files and programs changed by hand, as batches of its history (`query.history`). */
export function textHistory(folder: string | undefined): HistoryBatch[] {
  if (!folder) return [];
  const out = fileHistory(itemDir(folder)).slice(-NEWEST).map((e) => ({ at: e.at, by: e.by, why: e.why, text: `Changed ${e.file}` }));
  const code = codeDir(folder);
  for (const program of programNames(code)) {
    for (const e of programLog(join(code, program)).filter((x) => x.what === "write").slice(-NEWEST)) out.push({ at: e.at, by: e.by, why: e.why, text: e.files?.length ? `Program ${program}: wrote ${e.files.join(", ")}` : `Program ${program}: its title, summary or part` });
  }
  return out.sort((a, b) => a.at.localeCompare(b.at)).slice(-NEWEST)
    .map((e, i) => ({ batch: i + 1, from: e.at, to: e.at, actor: e.by, area: "files" as const, changes: [{ text: e.text, ...(e.why ? { why: e.why } : {}) }] }));
}
