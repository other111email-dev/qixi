/**
 * The rules agents read in a knowledge base (Qixi Q0005, batch 27 e8), in order: `AGENTS.md` (shared, everyone's),
 * the project's optional `projects/<p>/AGENTS.md`, then `AGENTS.local.md` (this person's, git-ignored). Where a later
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

/** The files in read order that exist, with their text. `project`: the open cell's project folder name. */
export function agentRuleFiles(kb: string, project?: string): { path: string; text: string }[] {
  const paths = ["AGENTS.md", ...(project ? [`${PROJECTS_DIR}/${project}/AGENTS.md`] : []), "AGENTS.local.md"];
  return paths.flatMap((path) => {
    const text = read(join(kb, path));
    return text ? [{ path, text }] : [];
  });
}

/** The rules as one prompt section, or undefined when there are none. */
export function agentRulesText(kb: string, project?: string): string | undefined {
  const files = agentRuleFiles(kb, project);
  if (!files.length) return undefined;
  return [
    "Rules for agents in this knowledge base, in the order they apply (AGENTS.md, the project's AGENTS.md, then the person's AGENTS.local.md). Where a later file contradicts an earlier shared one, follow the shared one and say so.",
    ...files.map((f) => `--- ${f.path} ---\n${f.text}`),
  ].join("\n\n");
}
