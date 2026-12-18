/**
 * The knowledge base's own structure (batch 31 f10, Qixi Q0017): its top folders and its top AGENTS.md / README.md.
 * Nobody deletes these from Zhinü or Niulang: the Files menus offer no Delete on them, and the server's
 * `files.delete` refuses them for people and agents alike. Ben, 2026-12-09: "i found something dangerous. users can
 * potentially accidentally delete a lot of stuff". Names from packages/kb/src/layout.ts (D0459) plus `lab` and
 * `scratch`, which the knowledge base also keeps at its top.
 */
export const KB_STRUCTURE_FOLDERS = ["_kb", "projects", "libraries", "technologies", "production", "lab", "chat", "scratch"] as const;
export const KB_STRUCTURE_FILES = ["AGENTS.md", "README.md"] as const;

/** Is this path (relative to the knowledge base, forward slashes) part of its structure? */
export function isKbStructure(rel: string): boolean {
  // Without case (batch 31 review): on a case-insensitive disk "Projects" or "readme.md" is the same folder or file.
  const p = rel.replace(/^\.\/+/, "").replace(/\/+$/, "").toLowerCase();
  if (!p || p === ".") return true;
  if (p.includes("/")) return false;
  return KB_STRUCTURE_FOLDERS.some((f) => f.toLowerCase() === p) || KB_STRUCTURE_FILES.some((f) => f.toLowerCase() === p);
}

/**
 * A delete big enough that the person types its name first (f10, as GitHub does for a repository): a folder with
 * more than one cell, or more than 50 files.
 */
export const DELETE_TYPE_NAME_FILES = 50;
export const deleteNeedsName = (counts: { cells: number; files: number }) => counts.cells > 1 || counts.files > DELETE_TYPE_NAME_FILES;

/** "1 cell, 14 files, 2.7 MB" (f10): what a delete takes, in words. */
export function countsText(r: { files?: number; bytes?: number; cells?: number }): string {
  const n = (k: number, one: string) => `${k} ${one}${k === 1 ? "" : "s"}`;
  const b = r.bytes ?? 0;
  const size = b >= 1e9 ? `${(b / 1e9).toFixed(1)} GB` : b >= 1e6 ? `${(b / 1e6).toFixed(1)} MB` : b >= 1e3 ? `${Math.round(b / 1e3)} kB` : `${b} B`;
  return [...(r.cells ? [n(r.cells, "cell")] : []), n(r.files ?? 0, "file"), size].join(", ");
}

