/**
 * A cell that is there already is everybody's (Qixi Q0101): what the server says instead of making a second one, to the
 * page (`error.there`, or `there` in an import's answer) and to agents (the words).
 */
export interface CellThere {
  /** Its id. */
  cell: string;
  title: string;
  /** Its folder in the knowledge base. */
  dir: string;
  /** Its project's title, or its library. */
  home?: string;
  /** `name`: something new was to have this name. `file`: the same file was imported before. */
  why: "name" | "file";
  /** It has a schematic; without one it is mechanical, or a library's part. */
  schematic: boolean;
  /** Only a part, or only an assembly: those two may share a name in one project. */
  only?: "part" | "assembly";
  /** It is a library's cell. */
  library?: true;
  /** Who made it, where people sign in and it is known. */
  by?: string;
  /** Whoever asks made it. */
  mine?: true;
}

/** Whose it is, in brackets; nothing on one's own computer. */
const whose = (t: CellThere): string => (t.mine ? " (you made it)" : t.by ? ` (${t.by} made it)` : "");

/** What is said when nothing is made because a cell has the name, or the file. Read by people and by agents. */
export const takenWords = (t: CellThere): string =>
  t.why === "file"
    ? `This file is already here as "${t.title}"${whose(t)}: ${t.cell}. Everybody works on the same one. Open it, or make another one under the name you typed`
    : t.library
    ? `The library cell "${t.title}" (${t.dir}) already has this name. Use that one, or give another name`
    : `There is already a cell "${t.title}" ${t.home ? `in project "${t.home}"` : "here"}${whose(t)}: ${t.cell}. Everybody works on the same one. Open it, or give another name if you mean something else`;

/** What is said when a cell of another project has the name of the one that is made. */
export const alsoWords = (t: CellThere): string =>
  `${t.library ? `The library "${t.home ?? ""}"` : t.home ? `Project "${t.home}"` : "This knowledge base"} has a cell "${t.title}" too${whose(t)}: ${t.cell}. The new one is a cell of its own, and changes in one don't show in the other`;

/** The same at the end of an agent's answer. */
export const alsoText = (r: { also?: CellThere }): string => (r.also ? ` ${alsoWords(r.also)}. Tell the person.` : "");

/** At the end of an agent's answer, when what it named as a new part was there: it went into that one. */
export const ontoText = (r: { onto?: { cell: string; title: string } }): string => (r.onto ? ` Added to the existing "${r.onto.title}" (${r.onto.cell}): no new part was made. If a new one was meant, undo this and use another item id.` : "");

/** What is said when an import opened the cell that is there. */
export const fileThereWords = (t: CellThere): string =>
  `This file is already here as "${t.title}"${whose(t)}, so that one is open and nothing was made. Everybody works on the same one`;

/**
 * One name for the content of imported files, in whatever order they were chosen. Not for security: it only has to tell
 * files apart, and it has to work on a page without https, where the browser gives no hash of its own.
 */
export function filesHash(files: readonly Uint8Array[]): string {
  const one = (b: Uint8Array): string => {
    let x = 0x811c9dc5, y = 0x9747b28c;
    for (let i = 0; i < b.length; i++) {
      x = Math.imul(x ^ b[i]!, 0x01000193);
      y = Math.imul(y ^ b[i]!, 0x5bd1e995);
      y ^= y >>> 15;
    }
    return `${b.length.toString(16)}-${(x >>> 0).toString(16).padStart(8, "0")}${(y >>> 0).toString(16).padStart(8, "0")}`;
  };
  return [...new Set(files.map(one))].sort().join("+");
}
