/** Opens the windows that copy a project to or from another Qixi (Q0063); the windows themselves load on first use (ProjectCopy.tsx). */
export type ProjectCopyAsk = { send: { project?: string } } | { take: File };
const EVENT = "zhinu-project-copy";
const ask = (detail: ProjectCopyAsk) => window.dispatchEvent(new CustomEvent(EVENT, { detail }));
export const openCopyProject = (project?: string) => ask({ send: project ? { project } : {} });
export const openTakeProject = (file: File) => ask({ take: file });
export function onProjectCopy(fn: (a: ProjectCopyAsk) => void): () => void {
  const on = (e: Event) => fn((e as CustomEvent<ProjectCopyAsk>).detail);
  window.addEventListener(EVENT, on);
  return () => window.removeEventListener(EVENT, on);
}
