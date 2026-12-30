/**
 * What a phone's page shows (Qixi Q0280, Q0281): one window, or two where there is room for two. A place is a window of the dock by its id, the Chat
 * or Workspace and files; the last two are drawn beside the dock (one chat, one box to write in), but are opened, left and gone
 * back to like any window. Pure, so it is tested without a page.
 */
export const CHAT_PLACE = "chat", FILES_PLACE = "explorer"; // CHAT_PANEL and FILES_PANEL: their files ask for the layout
export interface Places {
  seen: readonly string[];
  /** The one used last: Tools and the menu's name are its. */
  used: string | undefined;
}
/** How two windows stand: not at all, side by side, or one above the other. */
export type Room = "one" | "beside" | "above";
/**
 * Chosen, not measured, and only here (Q0281): a window gets at least this many px each way; two above one another only on a page at
 * least `ABOVE_WIDTH` wide. So a phone on its side has one: its two would be too low.
 */
export const LEAST = 400, ABOVE_WIDTH = 600;
/** What the bar at the bottom takes with its two rows. Also for a low page, whose bar has one: else two would come and go as a browser's own bar does. */
const BAR = 110;
/** By the room the page has now, whatever the device is called: a page on half of a tablet's screen may be a phone's. */
export function roomOf(pageWidth: number, pageHeight: number, screen?: { width: number; height: number }): Room {
  // A phone that asks for the desktop's page has one of 980 px on 412: what counts is the size it is seen at. (By the longer and the
  // shorter side: some devices' screens don't turn with them.)
  const [long, short] = [Math.max(pageWidth, pageHeight), Math.min(pageWidth, pageHeight)];
  const seen = screen?.width && screen.height ? Math.min(1, Math.max(screen.width, screen.height) / long, Math.min(screen.width, screen.height) / short) : 1;
  const width = pageWidth * seen, height = pageHeight * seen, high = height - BAR, beside = width / 2 >= LEAST && high >= LEAST, above = width >= ABOVE_WIDTH && high / 2 >= LEAST;
  return height > width ? (above ? "above" : beside ? "beside" : "one") : beside ? "beside" : above ? "above" : "one";
}
/** Less room: the one used last stays, and `before` says how it was. More: the other one is there again. */
export function resized(p: Places, room: number, before: Places | undefined): { now: Places; before: Places | undefined } {
  if (room < 2 && p.seen.length > 1) return { now: { seen: p.used ? [p.used] : p.seen.slice(0, 1), used: p.used }, before: p };
  if (room > 1 && before && p.seen.length === 1) {
    const at = p.seen[0]!;
    return { now: { seen: before.seen.includes(at) ? before.seen : before.seen.map((x) => (x === before.used ? at : x)), used: at }, before: undefined };
  }
  return { now: p, before };
}

/** Shown, in the place of the one that wasn't used last where there is no room for one more. */
export function put(p: Places, id: string, room: number): Places {
  if (p.seen.includes(id)) return p.used === id ? p : { seen: p.seen, used: id };
  if (room < 2 || !p.seen.length) return { seen: [id], used: id };
  if (p.seen.length < room) return { seen: [...p.seen, id], used: id };
  return { seen: p.seen.map((x) => (x === p.used ? x : id)), used: id };
}
/** Not shown any more; `instead` where nothing else is. */
export function leave(p: Places, id: string, instead?: string): Places {
  const seen = p.seen.filter((x) => x !== id), left = seen.length ? seen : instead && instead !== id ? [instead] : [];
  return { seen: left, used: p.used && left.includes(p.used) ? p.used : left[0] };
}

/**
 * Which windows to close so that a phone's memory isn't filled: of a kind that has several (a schematic of each cell looked at, a
 * file each), those not seen for longest, over `most` in all. Never the only one of its kind (the Lab, a live run's Plot), nor one
 * that `keep` says something about. `windows` in the order they were seen, the last one first.
 */
export function tooMany<W extends { id: string; kind: string }>(windows: readonly W[], keep: (w: W) => boolean, most = MOST_WINDOWS): W[] {
  const left = [...windows], out: W[] = [];
  for (let i = left.length - 1; i > 0 && left.length > most; i--) {
    const w = left[i]!;
    if (keep(w) || !left.some((x) => x !== w && x.kind === w.kind)) continue;
    left.splice(i, 1);
    out.push(w);
  }
  return out;
}
/**
 * What `tooMany` keeps: the window in front, those a computer's page had before it was made narrow (they come back with it, and a
 * closed one would be gone from its arrangement), one that holds something unsaved, and the Plot that follows a live run.
 */
export const notClosed = (o: { inFront: string | undefined; computers: readonly string[]; asks(id: string): boolean }) => (w: { id: string }): boolean =>
  w.id === o.inFront || o.computers.includes(w.id) || w.id === "plot:follow" || o.asks(w.id);
/** Chosen, not measured. */
export const MOST_WINDOWS = 8;
