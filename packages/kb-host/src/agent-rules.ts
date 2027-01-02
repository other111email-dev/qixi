/**
 * The rules agents read in a knowledge base (Qixi Q0005, batch 27 e8), in order: `AGENTS.md` (shared, everyone's),
 * the optional `AGENTS.md` of each folder on the way from `projects/` to the cell, then `AGENTS.local.md` (this person's, git-ignored). Where a later
 * one contradicts an earlier shared one, the shared one wins and the agent says so. Each file is capped so a long one
 * can't crowd out the rest of the prompt.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { PROJECTS_DIR } from "@zhinu/kb";

const CAP = 8000;
const read = (p: string) => {
  try {
    const t = readFileSync(p, "utf8").trim();
    return t.length > CAP ? `${t.slice(0, CAP)}\n… (cut at ${CAP} characters; read the file for the rest)` : t;
  } catch {
    return undefined;
  }
};

/** The files in read order that exist, with their text. `project`: the folder the open cell is in, under `projects/` (`robot`, `robot/boards`). */
export function agentRuleFiles(kb: string, project?: string): { path: string; text: string }[] {
  const paths = ["AGENTS.md", ...(project ?? "").split("/").filter(Boolean).map((_, i, all) => `${PROJECTS_DIR}/${all.slice(0, i + 1).join("/")}/AGENTS.md`), "AGENTS.local.md"];
  return paths.flatMap((path) => {
    const text = read(join(kb, path));
    return text ? [{ path, text }] : [];
  });
}

/**
 * The rules as one prompt section, or undefined when there are none. `shared`: for someone other than the owner of this
 * Qixi, whose AGENTS.local.md is the owner's own and is left out.
 */
export function agentRulesText(kb: string, project?: string, o: { shared?: boolean } = {}): string | undefined {
  const files = agentRuleFiles(kb, project).filter((f) => !o.shared || f.path !== "AGENTS.local.md");
  if (!files.length) return undefined;
  return [
    "Rules for agents in this knowledge base, in the order they apply (AGENTS.md, the AGENTS.md of the folders the cell is in, then the person's AGENTS.local.md). Where a later file contradicts an earlier shared one, follow the shared one and say so.",
    ...files.map((f) => `--- ${f.path} ---\n${f.text}`),
  ].join("\n\n");
}
