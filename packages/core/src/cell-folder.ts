/**
 * A new cell's folder name (batch 26 d9, Zhinü D0471): a slug of the name typed, as mockup M1 §2 draws it ("Tube
 * preamp" → `tube-preamp`, saved as `projects/ecc83-preamp/tube-preamp/`). The typed name stays the cell's name (its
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
 * The project a cell is in (Zhinü's Add a cell… and the agent's create_cell default to it, batch 32 g5). `cellId` is the
 * cell's id (`cells`, Qixi Q0084) or its path in the knowledge base (`projects/<project>/<cell>`).
 */
export function projectOfCell(cellId: string | undefined, projects: { folder: string; items: string[]; cells?: string[] }[]): string | undefined {
  if (!cellId) return undefined;
  const m = /^projects\/([^/]+)\//.exec(cellId);
  if (m && projects.some((p) => p.folder === m[1])) return m[1];
  const byId = projects.find((p) => p.cells?.includes(cellId));
  // A folder's name: from a session that doesn't say the ids, or a name from before (`my/<folder>`).
  const leaf = cellId.split("/").pop();
  return (byId ?? projects.find((p) => leaf && p.items.includes(leaf)))?.folder;
}

/** The project a new cell goes in when none is said: the open cell's, but not another person's where people sign in (Q0074); undefined: one of its own. */
export function projectForNew(cellId: string | undefined, projects: { folder: string; items: string[]; cells?: string[]; others?: true }[]): string | undefined {
  const p = projectOfCell(cellId, projects);
  return projects.find((x) => x.folder === p)?.others ? undefined : p;
}
