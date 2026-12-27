/**
 * The open design's board in the page (D0071): loaded from the session when
 * something needs it (D0197): its board panel is showing, the board changed, an
 * agent shows something with the board (a probe, show_details with a board),
 * Find goes to the board. Not when a design opens: a big board (vme-wren's is a
 * 41 MB message, a million zone-fill points) cost the page hundreds of MB that
 * nothing used. Attached to the design when the person opens board files while
 * a design is open.
 */
import { onCellRenamed } from "../cell-renames.ts";
import type { SessionClient } from "@zhinu/core";
import { useEffect } from "react";
import { boardViewer } from "./api.ts";
import { fromBase64, readFiles, toBase64 } from "./open-files.ts";

/** The design whose board was asked for, and that load (so asking twice loads once). */
let asked: { designId: string; done: Promise<void> } | undefined;
/** The loads under way: a cell that gets a new id meanwhile (Qixi Q0084) is waited for by that one. */
const loads = new Set<{ designId: string }>();
onCellRenamed(({ from, to }) => {
  if (asked?.designId === from) asked = { ...asked, designId: to };
  for (const l of loads) if (l.designId === from) l.designId = to;
  boardViewer.renamed(from, to);
});

/** Load the design's board into the main viewer if it isn't there yet (D0197); resolves when it's there (or there is none). */
export function ensureDesignBoard(client: SessionClient | undefined, designId: string | undefined): Promise<void> {
  if (!client || !designId) return Promise.resolve();
  if (asked?.designId !== designId) asked = { designId, done: load(client, designId, false) };
  return asked.done;
}

/** Put the design's board back in the main viewer after something else was shown there (the GF180 sample, D0266). */
export function showDesignBoardAgain(client: SessionClient, designId: string): Promise<void> {
  reload(client, designId, false, true);
  return asked!.done;
}

/** Load it again (the board changed), if it was asked for or `force`. */
function reload(client: SessionClient, designId: string, reveal: boolean, force: boolean): void {
  if (!force && asked?.designId !== designId) return;
  asked = { designId, done: load(client, designId, reveal) };
}

async function load(client: SessionClient, designId: string, reveal: boolean): Promise<void> {
  const of = { designId };
  loads.add(of);
  try {
    await loadFor(client, of, reveal);
  } finally {
    loads.delete(of);
  }
}

/** `of.designId` is read again after each answer: it follows the cell's new id. */
async function loadFor(client: SessionClient, of: { designId: string }, reveal: boolean): Promise<void> {
  // Without its zone fills first (batch-6 B: most of a big board), then the fills.
  let b = await client.call("layout.file", { fills: false }).catch(() => null);
  // Another design's board: the session is still switching to this one (a window opened on it while the
  // connection was on the last design). Ask again for a few seconds rather than say "No board yet" for good
  // (batch 17 item 7: seen when one e2e spec opened a design right after another spec's).
  for (let i = 0; b && b.designId !== of.designId && i < 20 && asked?.designId === of.designId; i++) {
    await new Promise((r) => setTimeout(r, 250));
    b = await client.call("layout.file", { fills: false }).catch(() => null);
  }
  if (!b || b.designId !== of.designId) {
    if (asked?.designId === of.designId) asked = undefined; // e.g. the session was still switching: ask again next time
    // The previous design's board must not stay up as if it were this one's.
    if (boardViewer.get().designId && boardViewer.get().designId !== of.designId) boardViewer.closeBoard();
    return;
  }
  boardViewer.openBoard(b.board, { reveal, designId: of.designId, from: b.from, ...(b.fillsLater ? { fillsLater: true } : {}) });
  if (!b.fillsLater) return;
  const shown = boardViewer.get().board!;
  const f = await client.call("layout.fills", {}).catch(() => null);
  // Without them (the call failed) the board stays as it is, its pours not drawn.
  if (of.designId === boardViewer.get().designId) boardViewer.addFills(shown, f && f.designId === of.designId ? f.zones : []);
}

/** STEP bytes for the 3D view, fetched only when 3D is shown. */
export async function loadDesignStep(client: SessionClient): Promise<void> {
  const s = boardViewer.get();
  if (!s.board?.step || s.step?.name === s.board.step || !s.designId) return;
  // The board STEP's mesh, made on the server (batch 41 m1); the 3D view reads either (Board3D readStepOrMesh).
  const step = await client.call("layout.step", { mesh: true }).catch(() => null);
  if (step && boardViewer.get().designId === s.designId) boardViewer.openStep(step.name, fromBase64(step.mesh ?? step.base64 ?? ""));
}

/** Attach picked files to the open design (saved with it, D0071); returns false when there is no design to attach to. */
export async function attachToDesign(client: SessionClient | undefined, designId: string | undefined, files: File[]): Promise<boolean> {
  if (!client || !designId) return false;
  const read = await readFiles(files);
  const b = await client.call("layout.attach", { files: read.map((f) => ({ name: f.name, base64: toBase64(f.data) })) });
  boardViewer.openBoard(b.board, { designId: b.designId, from: b.from });
  return true;
}

/** Another design is open: its board isn't the one shown, and isn't loaded until asked for. */
function forget(designId: string): void {
  if (asked && asked.designId !== designId) asked = undefined;
  if (boardViewer.get().designId && boardViewer.get().designId !== designId) boardViewer.closeBoard();
}

export function useDesignBoard(client: SessionClient | undefined, designId: string): void {
  useEffect(() => {
    if (!client || !designId) return;
    forget(designId);
    const offs = [
      // The same design opened again (e.g. re-imported): a board already shown is loaded again; another design's is let go.
      client.on("opened", (o) => (o.designId === asked?.designId ? reload(client, o.designId, false, false) : forget(o.designId))),
      // The board changed (attached, linked): show it.
      client.on("board", (o) => o.designId === designId && reload(client, designId, true, true)),
      // An agent shows something "with the board": bring it up (D0071).
      client.on("view", (v) => {
        if (!v.board) return;
        // Probes arrive as a transaction just before this; they're marked where they are: the board's view stays as the
        // person left it (Q0044: showing never moves the view; off screen, the edge marker's Go to).
        // Its marks are on the PCB, so not behind the breadboard (batch 47 item 2).
        const pcb = () => { const b = boardViewer.get(); return !!b.board && b.designId === designId && b.from !== "sketch"; };
        const go = () => setTimeout(() => boardViewer.reveal(v.board === "keep" ? undefined : v.board, pcb() ? { show: "pcb" } : {}), 150);
        if (boardViewer.get().designId === designId) go();
        else void ensureDesignBoard(client, designId).then(go);
      }),
    ];
    return () => offs.forEach((off) => off());
  }, [client, designId]);
}
