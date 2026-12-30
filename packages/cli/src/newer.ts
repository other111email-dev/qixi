/**
 * The command line doesn't touch a knowledge base newer than this Qixi (Q0111). Asked once, for every command, before its
 * code is loaded: a new command is covered without thinking of it. Only looking is let through, by name.
 */
import { existsSync } from "node:fs";
import { dirname, join, resolve } from "node:path";

/** Commands that only read what they are given (`export` and `import` write to their second argument, so that one is asked about). */
const READS = new Set(["nets", "netlist", "check", "log", "board"]);
/** Nothing of a knowledge base: this computer's list of people. */
const ELSEWHERE = new Set(["people"]);
/** Commands with a knowledge base of their own accord, when none is named. */
const BY_DEFAULT = new Set(["features", "cell", "tech", "models", "datasheet", "fit", "parts", "fab", "chat", "system", "unit", "lab", "bringup", "diagnose", "faults", "eval"]);

const above = (path: string): string | undefined => {
  for (let d = resolve(path); ; d = dirname(d)) {
    if (existsSync(join(d, "_kb", "kb.json"))) return d;
    if (dirname(d) === d) return undefined;
  }
};

/** Why this command isn't run, or undefined. */
export async function whyNewer(cmd: string, args: readonly string[]): Promise<string | undefined> {
  if (READS.has(cmd) || ELSEWHERE.has(cmd)) return undefined;
  // `kb show <file> --md` and `kb guide` print, git's merge driver gets temporary files. The rest of `kb` keeps an index in the folder.
  if (cmd === "kb" && (args[0] === "guide" || args[0] === "merge-driver")) return undefined;
  const asked = cmd === "import" || cmd === "export" ? args.slice(1, 2) : args;
  const kbs = new Set(asked.filter((a) => cmd === "import" || cmd === "export" || existsSync(a)).flatMap((a) => above(a) ?? []));
  if (!kbs.size && BY_DEFAULT.has(cmd)) kbs.add((await import("@zhinu/server/workspace")).defaultKb());
  if (!kbs.size) return undefined;
  const { whyKbShut } = await import("@zhinu/kb-host/newer");
  for (const kb of kbs) {
    const e = whyKbShut(kb);
    if (e) return `${e.message} (${kb})`;
  }
  return undefined;
}
