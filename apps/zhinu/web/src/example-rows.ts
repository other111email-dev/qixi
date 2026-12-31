/** The examples (Q0062) as rows under the cell search; no page needed. */
import { LOADING_EXAMPLES } from "@qixi/workbench";
import type { WindowBarProps } from "./WindowBar.tsx";

export interface ExampleRow { id: string; title: string; text: string; /** The test design it is made from. */ from: string; /** Already in the knowledge base, as this cell. */ cell?: string; /** Mechanical parts only: it opens in 3D. */ kind?: "assembly" }

/** The examples as rows under the cell search: one that is a cell here already is listed as a cell; one that opens in 3D stays, marked. `undefined`: not read yet, and it says so. */
export function exampleRows(list: readonly ExampleRow[] | undefined, add: (id: string) => void): NonNullable<WindowBarProps["actions"]> {
  if (!list) return [LOADING_EXAMPLES];
  return list.filter((x) => x.kind === "assembly" || !x.cell).map((x) => ({ id: `__example__${x.id}`, label: x.title, title: `${x.text} ${x.cell ? "Opens it" : "Adds it to your knowledge base and opens it"}${x.kind === "assembly" ? " in 3D" : ""}`, ...(x.kind === "assembly" ? { note: "opens in 3D" } : {}), example: true, hides: x.from, run: () => add(x.id) }));
}
