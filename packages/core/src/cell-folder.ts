import { cellNameOf } from "@zhinu/kb";

/**
 * A new cell's folder name (batch 26 d9, Zhinü D0471): a slug of the name typed, as mockup M1 §2 draws it ("Tube
 * preamp" → `tube-preamp`, saved as `projects/ecc83-preamp/tube-preamp.cell/`). The typed name stays the cell's name (its
 * title and the schematic's). Lower case, words joined by "-", accents dropped; letters of any script are kept, so a
 * name in Chinese keeps its characters. Portable (D0019).
 */
export function cellFolderName(name: string): string {
  const slug = name
    .trim()
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}._]+/gu, "-")
    .replace(/-+/g, "-")
    .replace(/^[-.]+|[-.]+$/g, "");
  return slug || "cell";
}

/**
 * Two names are one (Qixi Q0101): case, accents and what stands between words (spaces, dashes, "_") don't count. Signs do:
 * "+5V" isn't "-5V", "C" isn't "C++". A dash is a sign where no word is before it ("-5V", "Supply -5V") and at the end.
 */
export function cellNameKey(name: string): string {
  return name.trim().normalize("NFKD").replace(/[\u0300-\u036f]/g, "").toLowerCase()
    .replace(/[\u2010-\u2015\u2212]/g, "-")
    .replace(/(^|\s)-(?=[\p{L}\p{N}])/gu, "$1\u2212").replace(/-+$/, (m) => "\u2212".repeat(m.length))
    .replace(/[\s_-]+/g, " ").trim();
}

/**
 * The project a cell is in (Zhinü's Add a cell… and the agent's create_cell default to it, batch 32 g5). `cellId` is the
 * cell's id (`cells`, Qixi Q0084) or its path in the knowledge base (`projects/<project>/<cell>`).
 */
export function projectOfCell(cellId: string | undefined, projects: { folder: string; items: string[]; cells?: string[] }[]): string | undefined {
  if (!cellId) return undefined;
  const m = /^projects\/([^/]+)\//.exec(cellId);
  if (m && projects.some((p) => p.folder === m[1])) return m[1];
  const byId = projects.find((p) => p.cells?.includes(cellId));
  // A folder's name: from a session that doesn't say the ids, or a name from before (`my/<folder>`).
  const leaf = cellNameOf(cellId);
  return (byId ?? projects.find((p) => leaf && p.items.includes(leaf)))?.folder;
}

/** The project a new cell goes in when none is said: the open cell's, but not another person's where people sign in (Q0074), and a cell that stands by itself holds no other (Q0577); undefined: straight under projects/. */
export function projectForNew(cellId: string | undefined, projects: { folder: string; items: string[]; cells?: string[]; others?: true; lone?: true }[]): string | undefined {
  const p = projects.find((x) => x.folder === projectOfCell(cellId, projects));
  return p?.others || p?.lone ? undefined : p?.folder;
}
