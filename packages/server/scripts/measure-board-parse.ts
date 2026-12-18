/** How long the page's zod check of a big board takes (D0205), in Node: scripts/safe-run.sh node packages/server/scripts/measure-board-parse.ts */
import { Board } from "@zhinu/board";
import { boardFiles, loadBoard } from "../src/board.ts";
const [dir = "/usr/share/kicad/demos/vme-wren", root = "vme-wren.kicad_sch"] = process.argv.slice(2);
const b = loadBoard("x", boardFiles(undefined, { dir, root })!);
const text = JSON.stringify(b.board);
let t = performance.now();
const raw = JSON.parse(text);
console.log(`JSON.parse ${(performance.now() - t).toFixed(0)} ms`);
t = performance.now();
const parsed = Board.parse(raw);
console.log(`Board.parse (zod) ${(performance.now() - t).toFixed(0)} ms; parsed JSON ${(JSON.stringify(parsed).length / 1e6).toFixed(1)} MB vs ${(text.length / 1e6).toFixed(1)} MB`);
