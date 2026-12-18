import type { Anchor } from "@zhinu/core";

/**
 * Ask the schematic view in front to show something (SchematicPanel listens): selected and marked where it is; the
 * view never moves (Qixi Q0044): off screen an edge marker, on another sheet a line, each with Go to.
 */
export const showOnSchematic = (anchor: Anchor) => window.dispatchEvent(new CustomEvent("zhinu-show", { detail: anchor }));

/** Find's go (Q0044: the person asked to go there): the schematic opens its sheet and zooms to it. */
export const goOnSchematic = (anchor: Anchor) => window.dispatchEvent(new CustomEvent("zhinu-go", { detail: anchor }));
