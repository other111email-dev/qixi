/** How other windows open the Code window (apart from its code, which loads when it opens: batch 41 p2). */
export interface CodeRequest { /** Which program, by its folder's name; the first one without it. */ program?: string; /** Go to a line of the source (1-based). */ line?: number; file?: string; /** Changes with each ask. */ v?: number }
export const CODE_EVENT = "zhinu-code";
export function openCode(req: CodeRequest = {}) {
  window.dispatchEvent(new CustomEvent<CodeRequest>(CODE_EVENT, { detail: { ...req, v: Date.now() } }));
}
