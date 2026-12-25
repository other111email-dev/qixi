/**
 * The core-only run (ZHINU_E2E_FEATURES=core): only the specs where add-ons being off can matter. The run with every
 * add-on on already runs all the others, and running them twice cost 25 minutes a batch (Ben, 2026-12-23: "yes please").
 *
 *  - ADDON_AWARE: specs that expect something else with add-ons off (they ask `addonsOn` or `coreOnly`, or turn add-ons
 *    on and off). tests/tmp-cleanup/e2e-workers.test.ts fails when such a spec isn't listed.
 *  - CORE_JOURNEY: a person's way through the core with nothing else on: draw, wire, find a part, simulate, plot, lay
 *    out, route, export, files, knowledge, keys, chat, offline.
 *
 * Naming a spec or --grep runs it whether it is listed or not; ZHINU_E2E_CORE_ALL=1 runs every spec as before.
 */
export const ADDON_AWARE = [
  "addon-chunks", "b30-a-claude-code-chat", "b37-s6-window-unfold", "b38-b8-no-zoom-on-show", "board", "companion", "files", "items-views", "library-stack", "settings", "table-viewer",
  "top-bar-fit", "top-bar-items", "whiteboard", "window-cells",
];
export const CORE_JOURNEY = [
  "app", "app-keys", "b30-k-keys", "b32-s-symbol-view", "bar-menus", "buses", "chat-window", "fab",
  "footprints", "hotkey-commands", "knowledge", "layout-editor", "library-view", "offline", "phone", "pins", "plot-window",
  "route", "session-map", "simulate", "symbol-editor", "top-bar", "undo-own", "workbench",
];
export const CORE_SPECS = [...ADDON_AWARE, ...CORE_JOURNEY].map((n) => `${n}.spec.ts`);
