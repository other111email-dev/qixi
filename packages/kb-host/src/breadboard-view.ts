/**
 * The breadboard view (Niulang 0257): `<cell>/views/breadboard/wiring.json`, another way to build the cell's schematic
 * beside its PCB layout. A cell with a program for a board Qixi can wire up has it without the file (laid out by rule);
 * any other cell only once someone added it, which writes the file. Reads only.
 */
import { existsSync, lstatSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { BREADBOARD_VIEW, readCellReadme } from "@zhinu/kb";

/** The program targets whose board can be put on a breadboard (server code/wiring.ts). */
const WIRED_UP = new Set(["uno", "nano", "pico", "esp32"]);

/** `views`: the cell's view folders; with `breadboard` added when its program gives it one. */
export function withBreadboard(cell: string, views: string[]): string[] {
  if (views.includes(BREADBOARD_VIEW) || !views.includes("code") || !views.includes("schematic")) return views;
  const code = join(cell, "views", "code");
  try {
    const runs = readdirSync(code, { withFileTypes: true }).filter((e) => e.isDirectory()).slice(0, 100).some((e) => {
      try {
        const f = join(code, e.name, "code.json"), s = lstatSync(f);
        return s.isFile() && s.size < 512 * 1024 && WIRED_UP.has((JSON.parse(readFileSync(f, "utf8")) as { target?: string }).target ?? "");
      } catch {
        return false;
      }
    });
    return runs ? [...views, BREADBOARD_VIEW].sort() : views;
  } catch {
    return views;
  }
}

/**
 * A cell copied from a KiCad file whose schematic wasn't changed here yet: its README says what it was imported from, and
 * `views/schematic/` holds nothing, since Zhinü still draws it from the KiCad file (D0058): empty, or not there at all,
 * as after a git clone or a sync, which carry no empty folders. A program, a breadboard or a chat makes such a cell. It
 * has a schematic all the same. Undefined: it is none. Reads the README only then.
 */
export function kicadStub(cell: string): string | undefined {
  try {
    if (existsSync(join(cell, "views/schematic")) && readdirSync(join(cell, "views/schematic")).some((n) => !n.startsWith("."))) return undefined;
    const from = readCellReadme(readFileSync(join(cell, "README.md"), "utf8"))?.meta.importedFrom as { id?: unknown } | undefined;
    return typeof from?.id === "string" ? from.id : undefined;
  } catch {
    return undefined;
  }
}

/** The names under `<cell>/views/` that hold something (an empty folder left behind is no view), a KiCad copy's schematic too. Writes nothing. */
export function viewFolders(cell: string): string[] {
  const views = join(cell, "views");
  let out: string[];
  try {
    out = readdirSync(views, { withFileTypes: true }).filter((e) => e.isDirectory() && !e.name.startsWith(".") && readdirSync(join(views, e.name)).some((n) => !n.startsWith("."))).map((e) => e.name);
  } catch {
    out = []; // no views/ (an old cell, or a KiCad copy with nothing of its own that came by git): none
  }
  if (!out.includes("schematic") && kicadStub(cell)) out.push("schematic");
  return out.sort();
}
