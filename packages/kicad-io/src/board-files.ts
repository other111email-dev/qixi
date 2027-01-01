/**
 * A set of board files as one board (D0071), the same in the page and on the
 * server: a `.kicad_pcb` (D0064), board-model JSON, or the fab package any
 * tool writes (Gerber, drill, IPC-D-356, pick-and-place; D0065), with an
 * optional whole-board STEP for 3D. A board file picked alongside fab files wins.
 */
import { Board, boardFromLayout, GF180MCU, type Layout, layoutFromBoard, readGds, type Zone } from "@zhinu/board";
import { decodeText, importFabPackage } from "@zhinu/board/fab";
import { importKicadLayout } from "./layout-pcb.ts";
import { importKicadPcbFills, kicadPcbHasFills } from "./pcb.ts";

export interface BoardFile {
  name: string;
  data: Uint8Array;
}

export const isStepFile = (name: string): boolean => /\.(step|stp)$/i.test(name);

/**
 * `fills: false`: the board without its zone fills (`zones` empty), `fillsLater` when it has some; they come
 * from `importBoardFills` (batch-6 B). A `.kicad_pcb` is then parsed without building its fills at all.
 */
export function importBoardFiles(files: BoardFile[], opts: { fills?: boolean } = {}): { board?: Board; step?: BoardFile; fillsLater?: boolean } {
  let board: Board | undefined, step: BoardFile | undefined, layout: Layout | undefined;
  let later = false;
  const fab: BoardFile[] = [];
  for (const f of files) {
    if (isStepFile(f.name)) step = f;
    else if (/\.kicad_pcb$/i.test(f.name)) {
      const text = decodeText(f.data);
      layout = importKicadLayout(text, f.name, opts);
      board = undefined;
      later = opts.fills === false && kicadPcbHasFills(text);
    }
    else if (/\.json$/i.test(f.name)) { board = Board.parse(JSON.parse(decodeText(f.data))); layout = undefined; }
    // An IC layout (D0298): a GDS read with GF180MCU's layer numbers, the IC process we have (D0248); the board view draws its cells as graphics (D0250).
    else if (/\.gds$/i.test(f.name)) { layout = readGds(f.data, { technology: GF180MCU, fileName: f.name }); board = undefined; }
    else fab.push(f);
  }
  if (!board && !layout && fab.length) board = importFabPackage(fab);
  // Every board goes through the layout database, the master copy (D0236, D0247): the board view, probes
  // and fab outputs read its projection, the same board as before (layout-pcb.test.ts checks that).
  if (board) layout = layoutFromBoard(board);
  board = layout ? boardFromLayout(layout) : undefined;
  // Other formats are imported whole: their fills are dropped here.
  if (board && opts.fills === false && board.zones.length) {
    later = true;
    board = { ...board, zones: [] };
  }
  if (board && step && !board.step) board = { ...board, step: step.name };
  return { ...(board ? { board } : {}), ...(step ? { step } : {}), ...(later ? { fillsLater: true } : {}) };
}

/** The board's zone fills, as `importBoardFiles(files).board.zones` has them (a `.kicad_pcb`: without building the rest). */
export function importBoardFills(files: BoardFile[]): Zone[] {
  // The board file that wins in importBoardFiles: the last .kicad_pcb or .json.
  const main = files.filter((f) => /\.(kicad_pcb|json)$/i.test(f.name)).pop();
  if (main && /\.kicad_pcb$/i.test(main.name)) return importKicadPcbFills(decodeText(main.data));
  return importBoardFiles(files).board?.zones ?? [];
}
