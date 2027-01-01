/**
 * Every layout tool the editor loads (D0263). A new tool is its own file that calls `registerLayoutTool` (and
 * `registerLayoutCardRow` / `registerLayoutStatus` for the selection card and the status line, e6, D0492; tools.ts)
 * when imported; add one import line here.
 * Batch 12: Check (layout-drc), Route (layout-route) and Pour (layout-pour) go here.
 */
import "./builtin-tools.ts";
import "./measure-tool.tsx";
import "./pour-tool.tsx";
import "./route-tool.tsx";
import "./ratsnest-tool.ts";
import "./touchup-tools.ts";
