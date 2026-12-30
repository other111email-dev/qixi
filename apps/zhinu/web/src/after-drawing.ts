/**
 * Runs `ask` a moment after a sheet is drawn, for what the first drawing doesn't need (batch 41: only the questions
 * before it count; Niulang holds its side panels' calls the same way, apps/niulang/src/calls.ts). A click or a key lets
 * it go at once, and so do ten seconds with no sheet drawn (a cell that opens on another window). Returns how to call it off.
 */
export function afterDrawing(ask: () => void): () => void {
  let timer: ReturnType<typeof setTimeout>;
  const until = Date.now() + 10_000;
  const off = () => {
    clearTimeout(timer);
    for (const e of ["pointerdown", "keydown"]) removeEventListener(e, go, true);
  };
  const go = () => (off(), ask());
  const look = () => {
    const drawn = !!document.querySelector("canvas.viewer[data-view]") || Date.now() > until;
    timer = setTimeout(drawn ? go : look, drawn ? 250 : 100);
  };
  for (const e of ["pointerdown", "keydown"]) addEventListener(e, go, true);
  look();
  return off;
}
