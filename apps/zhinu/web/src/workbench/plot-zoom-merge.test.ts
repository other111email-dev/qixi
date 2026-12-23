/** A Plot window's zoom when its view changes (batch 41 fx2): a strip zoomed here since the last view keeps its zoom. */
import { describe, expect, it } from "vitest";
import { type StripZoom, zoomFromView } from "./plot-zoom-merge.ts";

const none: StripZoom = { x: {}, y: {} };
const y1 = { "V|linear": { min: 0.2, max: 0.8 } };
const box = { min: 0.001, max: 0.0025 };

describe("zoomFromView", () => {
  it("takes the view's zoom when nothing was zoomed here since", () => {
    const strips = [{ id: "s1", y: y1 }, { id: "s2" }];
    const { view, zoom } = zoomFromView(strips, none, none);
    expect(zoom).toEqual({ x: {}, y: { s1: y1, s2: {} } });
    expect(view).toEqual(zoom);
  });

  it("the late view of an earlier commit doesn't undo a box zoom made since (the e2e race)", () => {
    // The last view: nothing zoomed. Here: s1's y (the Ctrl+wheel, being committed) and s2's x (the box zoom, after it).
    const last: StripZoom = { x: {}, y: { s1: {}, s2: {} } };
    const here: StripZoom = { x: { s2: box }, y: { s1: y1, s2: {} } };
    // The view of the first commit: s1's y only.
    const { view, zoom } = zoomFromView([{ id: "s1", y: y1 }, { id: "s2" }], here, last);
    expect(zoom.x).toEqual({ s2: box });
    expect(zoom.y).toEqual({ s1: y1, s2: {} });
    // What the view gave is remembered as given (s2 not zoomed): s2 stays "zoomed here" until a view has it.
    expect(view.x).toEqual({});
    const after = zoomFromView([{ id: "s1", y: y1 }, { id: "s2", x: box }], zoom, view);
    expect(after.zoom).toEqual({ x: { s2: box }, y: { s1: y1, s2: {} } });
  });

  it("a change from elsewhere still applies to strips not zoomed here, and a fit here stays fitted", () => {
    const last: StripZoom = { x: { s1: box, s2: box }, y: { s1: {}, s2: {} } };
    // Here: s2 fitted (its x removed) and not yet kept. Elsewhere (an agent): s1 zoomed to another range.
    const here: StripZoom = { x: { s1: box }, y: { s1: {}, s2: {} } };
    const other = { min: 0, max: 0.004 };
    const { zoom } = zoomFromView([{ id: "s1", x: other }, { id: "s2", x: box }], here, last);
    expect(zoom.x).toEqual({ s1: other });
  });

  it("a strip zoomed in y here keeps that y; a new strip takes the view's", () => {
    const last: StripZoom = { x: {}, y: { s1: {} } };
    const here: StripZoom = { x: {}, y: { s1: y1 } };
    const { zoom } = zoomFromView([{ id: "s1" }, { id: "s3", x: box }], here, last);
    expect(zoom).toEqual({ x: { s3: box }, y: { s1: y1, s3: {} } });
  });
});
