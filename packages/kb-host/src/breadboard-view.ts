/**
 * The breadboard view (Niulang 0257): `<cell>/views/breadboard/wiring.json`, another way to build the cell's schematic
 * beside its PCB layout. A cell with a program for a board Qixi can wire up has it without the file (laid out by rule);
 * any other cell only once someone added it, which writes the file. Reads only.
 */
import { lstatSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { BREADBOARD_VIEW } from "@zhinu/kb";

/** The program targets whose board stands on the table with its sockets known (server code/wiring.ts). */
const WIRED_UP = new Set(["uno"]);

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
