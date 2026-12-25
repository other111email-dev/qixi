/**
 * A page that holds unsaved text (D0534) asks before it goes. A browser puts that question itself; Electron only keeps
 * the window open and says nothing, so it is put here. `ask` answers true for "close it"; the smoke test gives its own.
 */
export function askBeforeLeaving(contents, ask) {
  contents.on("will-prevent-unload", (event) => {
    if (ask(contents)) event.preventDefault(); // Electron's way to say: leave all the same
  });
}
