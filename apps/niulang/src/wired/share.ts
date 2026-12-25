/**
 * What Zhinü's layout window takes of the breadboard's 3D (batch 47 item 2): the same scene and the same way of reading
 * the library's shapes, so a breadboard looks the same in both apps. `@niulang/app/breadboard`; loaded there on first use.
 */
export { type Stage, type WiredHit, WiredScene } from "./scene.ts";
export { readShapes } from "./library.ts";
export { type Change, newer, sameBuild, wrongWith } from "./change.ts";
