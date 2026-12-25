/**
 * Schematic ↔ board sync in the web app (D0067). The board viewer (D0066,
 * built in parallel) implements `BoardViewerApi`; `connectBoard` wires it to
 * the live session's shared selection and to the probe overlays, so the
 * board side needs only one call:
 *
 *   const disconnect = connectBoard({ viewer, board, client, project: () => z.project });
 *
 * The schematic side calls `schematicSelection` when its selection changes,
 * and reads board picks back from the session's "selection" event.
 */
import { type Board, type BoardKey, type BoardLink, linkBoard, type Side, toBoard, toSchematic } from "@zhinu/board";
import { type Anchor, anchorsToRefs, computeNetlist, type Methods, type Project, type ProbeMarker, probeMarkers, refsToAnchors, type SessionClient } from "@zhinu/core";

/** What the board viewer offers (2D and 3D alike). */
export interface BoardViewerApi {
  /** Highlight these footprints, pads and nets (empty: clear). */
  highlight(keys: BoardKey[]): void;
  /** Called when the person picks something on the board; returns an unsubscribe. */
  onPick(fn: (keys: BoardKey[]) => void): () => void;
  /** Draw these red/black probe markers (packages/render probeGlyph, same as the schematic); replaces earlier ones. */
  setMarkers(markers: ProbeMarker[]): void;
  /** The side being looked at, for choosing probe spots; `onSide` reports flips. */
  side(): Side;
  onSide?(fn: (side: Side) => void): () => void;
}

type Client = Pick<SessionClient, "on"> & { call(method: "selection.set", params: Methods["selection.set"]["params"]): Promise<unknown> };

/** The board link in use (one board per design at a time), for the schematic side. */
let current: { link: BoardLink; board: Board } | undefined;

/** Board keys for a schematic selection, if a board is connected. */
export function boardKeysFor(project: Project, anchors: Anchor[]): BoardKey[] {
  return current ? toBoard(current.link, anchorsToRefs(project, anchors)) : [];
}

/**
 * A pin picked by Find (or anything else that shares a pin, not a part): the schematic's own selection of
 * that part must not be sent after it and turn the board's pad back into the whole part (a race between the
 * panel's 300 ms debounce and the pick). Cleared as soon as the selection is anything else.
 */
let pinPick: string | undefined;
export const markPinPick = (partId: string | undefined) => {
  pinPick = partId;
  if (partId) setTimeout(() => pinPick === partId && (pinPick = undefined), 3000);
};
export const isPinPick = (ids: string[]) => (pinPick !== undefined && ids.length === 1 && ids[0] === pinPick ? true : (pinPick = undefined, false));

/** Share a schematic selection with the session, with its board keys. */
export function schematicSelection(client: Client, project: Project, anchors: Anchor[]): Promise<unknown> {
  return client.call("selection.set", { origin: "schematic", anchors, board: boardKeysFor(project, anchors) });
}

/** Redraw the connected board's probes from the design as the page has it now (call after the page applied a change). */
let refreshCurrent: (() => void) | undefined;
export const refreshBoardMarkers = () => refreshCurrent?.();

/** Mismatches between the open schematic and the connected board (another revision?), for the UI. */
export const linkIssues = () => current?.link.issues ?? [];

export function connectBoard(opts: { viewer: BoardViewerApi; board: Board; client: Client; project: () => Project | undefined }): () => void {
  const { viewer, board, client } = opts;
  let linkedSheets: unknown;
  const link = (): BoardLink | undefined => {
    const project = opts.project();
    if (!project) return undefined;
    if (!current || current.board !== board || linkedSheets !== project.sheets) {
      current = { board, link: linkBoard(board, computeNetlist(project).nets) };
      linkedSheets = project.sheets;
    }
    return current.link;
  };
  const markers = () => {
    const project = opts.project(), l = link();
    viewer.setMarkers(project && l ? probeMarkers(project, board, l, { side: viewer.side() }) : []);
  };
  // A pick of ours on its way to the session, else 0: what is heard before its answer is older than it, or its own echo,
  // and mustn't take back what is shown since (batch 46 item 1; the same rule as TableView's, batch 41 fx2).
  let picking = 0;
  const offs = [
    viewer.onPick((keys) => {
      const project = opts.project(), l = link();
      if (!project || !l) return;
      const n = ++picking;
      void client.call("selection.set", { origin: "board", board: keys, anchors: refsToAnchors(project, toSchematic(l, keys)) }).catch(() => undefined).finally(() => n === picking && (picking = 0));
    }),
    client.on("selection", (sel) => void (picking || viewer.highlight(sel?.board ?? []))),
    // The page applies changes on its own schedule, so the panel also calls refreshBoardMarkers when its design changes.
    client.on("txn", () => setTimeout(markers, 0)),
    client.on("opened", () => setTimeout(markers, 0)),
    viewer.onSide?.(markers) ?? (() => undefined),
  ];
  markers();
  refreshCurrent = markers;
  return () => {
    if (refreshCurrent === markers) refreshCurrent = undefined;
    for (const off of offs) off();
    if (current?.board === board) current = undefined;
  };
}
