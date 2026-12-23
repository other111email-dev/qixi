/**
 * A person's open gestures, for the Plot's keys (b15, D0513; batch 33 X review, finding 1). Its own module, loaded with
 * the first screen (App.tsx imports it), because the Plot's code loads when a Plot first opens (batch 41 p2): the
 * click that opens the first Plot comes before that, and must already be noted.
 */
// Only an open the person asked for takes the keys (batch 33 X review, finding 1): an agent plotting a run, a layout
// restored at startup or a run switched by an event mustn't move the focus or take F / Delete from the schematic.
// A person's open is a click or Enter / Space on something that isn't a drawing (a Files row, Plot, Open…), just
// before the window asks for its file; the window notes that when it asks, and arms once the data is in.
let lastOpenGesture = 0;
const OPEN_GESTURE_MS = 1500;
const gestureWindows = new WeakSet<Window>();
export function trackOpenGestures(win: Window | null | undefined) {
  if (!win || gestureWindows.has(win)) return;
  gestureWindows.add(win);
  const note = (e: Event) => {
    if (!e.isTrusted) return;
    if (e instanceof KeyboardEvent && e.key !== "Enter" && e.key !== " ") return;
    const t = e.target as Element | null;
    if (t?.closest?.("canvas")) return;
    lastOpenGesture = Date.now();
  };
  win.addEventListener("pointerdown", note, true);
  win.addEventListener("keydown", note, true);
}
if (typeof window !== "undefined") trackOpenGestures(window);
/** Whether a person's open gesture came just now (the window asking for its file is one of theirs). */
export function openedByPerson() {
  return Date.now() - lastOpenGesture < OPEN_GESTURE_MS;
}

