/**
 * Before a simulation runs: do the files its deck includes hold commands (Q0057, batch 43 rl)?
 *
 * ngspice runs a `.control` block or a `*#` line of an included file, and of the files that one includes, as it runs the
 * deck's own (ngspice 47 src/frontend/inp.c, inp_spsource; seen with `shell`). A simulation file's own commands are seen
 * by the person and approved (D0124); a model library's aren't, and it is often someone else's file. So such a run is
 * refused, with the file and line. A model needs no commands: they belong in the simulation file.
 */
import { isRoomFile } from "../rooms/store.ts";
import { existsSync, readFileSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, isAbsolute, join, resolve } from "node:path";
import { commandComment, endsControl, includePathOf, spiceLogicalLines, startsControl, XSPICE_REFUSED } from "@zhinu/core";
import { boxNeeded, mayNotRead } from "./box.ts";

/** Why a file's text would run something (undefined: it wouldn't), and its 0-based line. */
function commandIn(text: string): { line: number; why: string } | undefined {
  const lines = text.replace(/\r/g, "").split("\n");
  for (const [line, raw] of lines.entries()) {
    const why = commandComment(raw) ?? (startsControl(raw) || endsControl(raw) ? "a .control block, whose lines are commands to ngspice" : undefined);
    if (why) return { line, why };
  }
  for (const { text: l, line } of spiceLogicalLines(text)) {
    const why = XSPICE_REFUSED[/^\.model\s+\S+\s+([a-z_]\w*)/i.exec(l)?.[1]?.toLowerCase() ?? ""];
    if (why) return { line, why };
  }
  return undefined;
}

/** The file a line may read: `includePathOf`, and a one-word `.lib x`, which ngspice's PSpice and LTspice modes read as a file. */
const pathIn = (line: string) => includePathOf(line) ?? line.replace(/\r/g, "").trim().match(/^\.lib\S*\s+["']?([^"'\s]+)/i)?.[1];

/** Why this deck must not run in `cwd` (undefined: its included files hold no commands). A file that isn't there is ngspice's to report. */
export const includedCommand = (deck: string, cwd: string): string | undefined => deckFiles(deck, cwd).refused;

/** Files that XSPICE's code models read (core xspice.ts): their parameters with a plain file name. */
const CODE_MODEL_FILE = /\b(?:state_file|input_file|file)\s*=\s*"?([^"\s/\\)]+)"?/gi;

/**
 * The files a deck reads, also through each other: what the sandbox shows it (Q0095). `refused`: why it must not run.
 * `vars`: the variables of the environment that its paths have in them. `cmPath`: where code models look for theirs.
 */
export function deckFiles(deck: string, cwd: string, cmPath?: string): { refused?: string; files: string[]; vars: Record<string, string> } {
  const seen = new Set<string>(), vars: Record<string, string> = {};
  const refused = follow(deck, cwd, seen, vars);
  if (refused) return { refused, files: [], vars: {} };
  const files = [...seen].filter((f) => statSync(f, { throwIfNoEntry: false })?.isFile());
  if (cmPath) for (const m of [deck, ...files.map((f) => readFileSync(f, "utf8"))].flatMap((t) => [...t.matchAll(CODE_MODEL_FILE)])) {
    const f = join(cmPath, m[1]!);
    if (statSync(f, { throwIfNoEntry: false })?.isFile()) files.push(f);
  }
  return { files: [...new Set(files)], vars };
}

function follow(deck: string, cwd: string, seen: Set<string>, vars: Record<string, string>): string | undefined {
  // Where ngspice looks (inpcom.c, inp_pathresolve_at): the run's folder, the including file's, then that of an earlier include.
  // Every file that is there is read, so which one ngspice would take doesn't matter.
  const dirs = new Set<string>([resolve(cwd)]);
  const todo: { name: string; from: string }[] = [];
  const collect = (text: string, from: string) => {
    for (const line of text.split("\n")) {
      const name = pathIn(line);
      if (name) todo.push({ name, from });
    }
  };
  collect(deck, "the simulation");
  // Again until no file and no folder is new: a name may only be found from a folder met later.
  for (let i = 0, round = 0; i < todo.length; ) {
    const { name, from } = todo[i]!;
    let path = name;
    if (name.startsWith("$")) {
      const [, v, rest] = /^\$(\w+)([/\\][^$]*)?$/.exec(name) ?? [];
      const value = v && process.env[v];
      if (!value) return `${from} includes ${name}: write the file's path without a variable, so Qixi can check it before ngspice reads it`;
      // On a server the environment is Qixi's own, not something for a deck to ask about.
      if (boxNeeded()) return `${from} includes ${name}: on a server a path can't have a variable in it`;
      vars[v] = value;
      path = value + (rest ?? "");
    } else if (/^~[/\\]/.test(name)) path = join(homedir(), name.slice(2));
    for (const abs of isAbsolute(path) ? [path] : [...dirs].map((d) => join(d, path))) {
      if (seen.has(abs) || !existsSync(abs)) continue;
      const no = isRoomFile(abs) ? "it belongs to the shared rooms or tasks of the Chat window" : mayNotRead(abs);
      if (no) return `${from} includes ${name}, which isn't read: ${no}`;
      seen.add(abs);
      if (!statSync(abs).isFile()) {
        if (/[./\\]/.test(name)) return `${from} includes ${abs}, which isn't a file`;
        continue;
      }
      const text = readFileSync(abs, "utf8");
      const c = commandIn(text);
      if (c) return `${abs}, line ${c.line + 1}: ${c.why}. Qixi doesn't run commands from an included file. If you trust them, move them into the simulation file; else take that line out or use another model.`;
      dirs.add(dirname(abs));
      collect(text, abs);
    }
    i++;
    if (i === todo.length && round !== seen.size) (round = seen.size), (i = 0);
  }
  return undefined;
}
