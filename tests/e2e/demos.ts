/**
 * Each spec that opens KiCad's ecc83 demo gets its own copy of it (batch 17 item 7). The e2e server runs
 * over one workspace for the whole run, and Zhinü keeps its copy of a KiCad design there by id
 * ("demo/ecc83"), board, technology and layout included; so a spec that changed that copy (a 4-layer
 * stackup, a deleted track, a placed board) left it changed for the next one, and specs failed in a full
 * run that passed alone. The config points the server at a demos folder of links (playwright.config.ts):
 * every installed demo under its own name, plus `ecc83-<spec>` for each name below, all to the same
 * read-only original. Each such id is a separate Zhinü copy.
 */
/** The installed demos (the links point here; the server itself gets the links folder). */
export const KICAD_DEMOS = process.env["KICAD_DEMOS_DIR"] ?? "/usr/share/kicad/demos";

/** The specs with their own ecc83 copy (the link names: `ecc83-<name>`). */
export const ECC83_SPECS = [
  "board-text", "drc", "fab", "items", "keys", "layout-editor", "layout-panels", "layout-phone", "layer-list-width", "layout-proposals", "measure", "multilayer", "part-views", "pour", "ratsnest", "route", "route-keep", "steps", "view-bars", "marks", "menus", "universal-draw", "drag-tracks", "delete-track", "rework", "marks-close", "drag-lines", "no-zoom", "parasitics", "fresh", "touchup", "layout-menu-phone", "layout-menu-phone-file", "schematic-menu-phone",
] as const;

/** The id of this spec's own ecc83 copy. */
export const ecc83 = (spec: (typeof ECC83_SPECS)[number]) => `demo/ecc83-${spec}`;
