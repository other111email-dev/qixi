/**
 * Where a knowledge base is on its computer (`/home/<name>/…`) stands in what a simulation run left: its deck, log and
 * results. That isn't for whoever gets the project, so a project file has `(knowledge base)` there instead (Qixi Q0063).
 */
import { homedir } from "node:os";
import { sep } from "node:path";

const RUN = /(^|\/)(runs|scratch)\//;
const TEXT = /\.(cir|txt|log|jsonl?|csv|net|sp|inc|lib)$/i;
const HERE = "(knowledge base)", HOME = "(home folder)";

/** The spellings a path has in files: as it is, in JSON (Windows), and with `/`. */
const spelled = (p: string) => [...new Set([p, JSON.stringify(p).slice(1, -1), p.split(sep).join("/")])];

export function withoutPlaces(path: string, data: Buffer, kb: string): Buffer {
  if (!RUN.test(path) || !TEXT.test(path)) return data;
  const text = data.toString("latin1"); // byte for byte, whatever the file's encoding
  let next = text;
  for (const [places, word] of [[spelled(kb), HERE], [spelled(homedir()), HOME]] as const)
    for (const p of places) if (p.length > 3) next = next.split(Buffer.from(p).toString("latin1")).join(word);
  return next === text ? data : Buffer.from(next, "latin1");
}
