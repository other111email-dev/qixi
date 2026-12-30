/**
 * Bring what an older Qixi sent to this one's format, in its own folder before anything is compared (Qixi Q0063).
 *
 * The first Qixi that could make a project file had knowledge base format 21 (PROJECT_COPY_KB_MIN). A file that says it
 * is older was made up, and is refused before it is unpacked: the steps to 21 were written for a person's own folder.
 * Each later step (the ones ../index.ts runs at the start) is added here by hand, after reading it as a stranger would
 * write its input: names from files checked, links not followed. `migrate.test.ts` fails when one is missing.
 */
import { inFolder } from "@zhinu/kb-host/confined-fs";

export interface CopyStep { to: number; run(kb: string): void }
export const COPY_STEPS: readonly CopyStep[] = [];

export function migrateFolder(kb: string, from: number, steps: readonly CopyStep[] = COPY_STEPS): void {
  inFolder(kb, () => {
    for (const s of steps) if (s.to > from) s.run(kb);
  });
}
