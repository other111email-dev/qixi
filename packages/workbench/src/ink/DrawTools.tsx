/**
 * The Draw toolbar's tool chips (D0107), shared (batch 32 g3, D0507): Select, Pen, Eraser, the Shapes menu and Text,
 * as one component, so the one Draw (UniversalInk) and Zhinü's symbol window show the same chips with the same
 * behaviour and markup. Each caller says which tools it has (the symbol window leaves out Pen and Eraser and has
 * Line / Rectangle / Circle / Arc in its Shapes menu) and adds its own chips after these (the symbol window's Pin,
 * Reference and Name; Draw's colours). Uses the shared styles only (`.chip`, `.ink-menu-wrap`, `.ink-menu`).
 */
import type { ReactNode } from "react";

export interface DrawShape<T extends string = string> {
  tool: T;
  label: string;
}

export interface DrawToolsProps<T extends string> {
  /** The tool in use. */
  tool: T;
  onTool(t: T): void;
  /** The Shapes menu's entries, and the one its chip shows when no shape is in use. */
  shapes: readonly DrawShape<T>[];
  lastShape: T;
  /** The Shapes menu open (the caller keeps it, so a key can open it). */
  menu: boolean;
  onMenu(open: boolean): void;
  /** Which of the optional tools are there (Draw has both; the symbol window neither). */
  pen?: boolean;
  eraser?: boolean;
  /** The key hint after a tool's word (a `<kbd>`), by tool: "select", "pen", "eraser", "shapes", "text". */
  keyHint?(t: "select" | "pen" | "eraser" | "shapes" | "text"): ReactNode;
  /** Tooltips that differ from Draw's. */
  titles?: Partial<Record<"select" | "shapes" | "text", string>>;
  /** A phone's row has no room for all (Q0126): Pen, Eraser and Select in it, or the others. */
  part?: "first" | "rest";
  /** Tools' ids where they differ from the words (Draw: "select", "pen", "eraser", "text"). */
  ids?: { select: T; pen?: T; eraser?: T; text: T };
}

/** Select, [Pen, Eraser,] Shapes ▾, Text: the chips the Draw toolbar starts with. */
export function DrawTools<T extends string>(p: DrawToolsProps<T>) {
  const id = p.ids ?? ({ select: "select", pen: "pen", eraser: "eraser", text: "text" } as unknown as NonNullable<DrawToolsProps<T>["ids"]>);
  const hint = p.keyHint ?? (() => null);
  const isShape = p.shapes.some((x) => x.tool === p.tool);
  const chip = (t: T | undefined, word: string, title: string, k: "select" | "pen" | "eraser" | "text") =>
    t === undefined ? null : (
      <button type="button" data-tool={k} className={`chip${p.tool === t ? " on" : ""}`} aria-pressed={p.tool === t} onClick={() => p.onTool(t)} title={title}>
        {word} {hint(k)}
      </button>
    );
  if (p.part === "first") return <>{chip(id.pen, "Pen", "Draw freehand", "pen")}{chip(id.eraser, "Eraser", "Erase the strokes you go over", "eraser")}{chip(id.select, "Select", "Pick a drawing to move it, recolour it or delete it; press everything else on the page", "select")}</>;
  return (
    <>
      {p.part !== "rest" && chip(id.select, "Select", p.titles?.select ?? "Pick a drawing to move it, recolour it or delete it", "select")}
      {p.pen && chip(id.pen, "Pen", "Draw freehand", "pen")}
      {p.eraser && chip(id.eraser, "Eraser", "Erase the strokes you go over", "eraser")}
      <span className="ink-menu-wrap">
        <button type="button" className={`chip${isShape ? " on" : ""}`} aria-pressed={isShape} aria-haspopup="menu" aria-expanded={p.menu} onClick={() => (isShape ? p.onMenu(!p.menu) : (p.onTool(p.lastShape), p.onMenu(true)))} title={p.titles?.shapes ?? "Line, arrow, rectangle, ellipse or numbered step"}>
          {p.shapes.find((x) => x.tool === p.tool)?.label ?? "Shapes"} {hint("shapes")} ▾
        </button>
        {p.menu && (
          <span className="ink-menu" role="menu" aria-label="Shapes">
            {p.shapes.map((x) => (
              <button type="button" key={x.tool} role="menuitemradio" aria-checked={p.tool === x.tool} className={p.tool === x.tool ? "on" : ""} onClick={() => (p.onTool(x.tool), p.onMenu(false))}>{x.label}</button>
            ))}
          </span>
        )}
      </span>
      {chip(id.text, "Text", p.titles?.text ?? "Click where the words go, type, then Enter", "text")}
    </>
  );
}
