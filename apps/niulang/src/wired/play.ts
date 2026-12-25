/**
 * Play builds a program that isn't built, or whose source has changed, as Zhinü's Code window does (Ben, 2026-12-25:
 * "it says knob arm isn't built yet": the examples with a servo come without a build).
 */
import type { CodeProgram } from "@zhinu/core";

export interface PlayCalls {
  list(): Promise<{ programs: CodeProgram[]; noBuild?: string }>;
  build(program: string): Promise<CodeProgram>;
}

/** Ready to run, or an error in words. `building` is told when a build begins. An older build that can't be renewed here (no Arduino tools, not the owner) still runs, as before: the run says it is old. A build that runs and fails stops Play with its first error, as in Zhinü's Code window: running the program from before the change would hide the mistake. */
export async function builtForPlay(program: string, calls: PlayCalls, building: () => void): Promise<void> {
  const { programs, noBuild } = await calls.list(), p = programs.find((x) => x.name === program);
  if (!p || p.buildState === "current" || (noBuild && p.buildState === "old")) return; // one that is gone: the start says so
  if (noBuild) throw new Error(noBuild);
  building();
  let r: CodeProgram;
  try {
    r = await calls.build(program);
  } catch (e) {
    if (p.buildState === "old") return;
    throw e;
  }
  if (r.buildState === "current" || r.code.build?.ok) return; // built, and the source changed again meanwhile: the run says it is old
  const first = r.code.build?.problems.find((x) => x.severity === "error");
  throw new Error(`${p.code.title} didn't build${first ? `: ${first.text}` : ""}. Zhinü's Code window shows the whole message`);
}
