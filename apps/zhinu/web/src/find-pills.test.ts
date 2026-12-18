/** Mark ▸ (batch 35 n3, D0518): the person's marks from right-click, in Find's pills; gone when the cell closes. */
import { afterEach, describe, expect, it, vi } from "vitest";
import { findPills, layoutMarkTarget, MARK_CHOICES, markMenu, markTarget, RELEASE_GRACE_MS } from "./find-pills.ts";

afterEach(() => {
  findPills.clear("c1");
  findPills.clear("c2");
  vi.useRealTimers();
});

describe("Mark ▸", () => {
  it("offers Find's markers: highlight, red and black probes, circle, arrow, note", () => {
    const m = markMenu("c1", { target: "R1", kind: "part", text: "R1" });
    expect(m.label).toBe("Mark");
    expect(m.items.map((i) => i.label)).toEqual(["Highlight", "Probe (red)", "Probe (black)", "Circle", "Arrow", "Note…"]);
    expect(MARK_CHOICES).toHaveLength(6);
  });
  it("several marks at once, each in its own colour; the same mark again is not doubled", () => {
    const m = markMenu("c1", { target: "net:GND", kind: "net", text: "GND" });
    m.items[0]!.run();
    m.items[0]!.run();
    markMenu("c1", { target: "net:VIN", kind: "net", text: "VIN" }).items[0]!.run();
    markMenu("c1", { target: "R1.2", kind: "pin", text: "R1 pin 2" }).items[2]!.run();
    const list = findPills.get("c1");
    expect(list.map((p) => [p.target, p.marker, p.polarity ?? ""])).toEqual([["net:GND", "highlight", ""], ["net:VIN", "highlight", ""], ["R1.2", "probe", "black"]]);
    expect(new Set(list.map((p) => p.color)).size).toBe(3);
    expect(list.every((p) => p.from === "mark" && p.schematic && p.layout)).toBe(true);
    // A second, different marker on the same net is a mark of its own.
    markMenu("c1", { target: "net:GND", kind: "net", text: "GND" }).items[3]!.run();
    expect(findPills.get("c1").filter((p) => p.target === "net:GND").map((p) => p.marker)).toEqual(["highlight", "circle"]);
  });
  it("Note… asks the find field on that cell to open the pill's form", () => {
    const heard: (string | undefined)[] = [];
    const off = findPills.onForm(() => heard.push(findPills.takeForm("c1")));
    markMenu("c1", { target: "R1", kind: "part", text: "R1" }).items[5]!.run();
    off();
    const note = findPills.get("c1")[0]!;
    expect(note.marker).toBe("note");
    expect(heard).toEqual([note.id]);
    expect(findPills.takeForm("c1")).toBeUndefined();
  });
  it("marks are per cell", () => {
    findPills.mark("c1", { target: "R1", kind: "part", text: "R1" }, "highlight");
    expect(findPills.get("c2")).toEqual([]);
  });
});

describe("marks last while the cell is open", () => {
  it("go once the last window on the cell lets go, after the grace", () => {
    vi.useFakeTimers();
    const a = findPills.hold("c1");
    const b = findPills.hold("c1");
    findPills.mark("c1", { target: "R1", kind: "part", text: "R1" }, "arrow");
    a();
    vi.advanceTimersByTime(RELEASE_GRACE_MS * 2);
    expect(findPills.get("c1")).toHaveLength(1); // b still shows the cell
    b();
    b(); // a second release changes nothing
    vi.advanceTimersByTime(RELEASE_GRACE_MS - 1);
    expect(findPills.get("c1")).toHaveLength(1);
    vi.advanceTimersByTime(2);
    expect(findPills.get("c1")).toEqual([]);
  });
  it("a window that takes hold again within the grace (a re-mount) keeps them", () => {
    vi.useFakeTimers();
    const a = findPills.hold("c1");
    findPills.mark("c1", { target: "R1", kind: "part", text: "R1" }, "circle");
    a();
    const again = findPills.hold("c1");
    vi.advanceTimersByTime(RELEASE_GRACE_MS * 2);
    expect(findPills.get("c1")).toHaveLength(1);
    again();
  });
});

describe("what a right-click marks", () => {
  const project = {
    sheets: { "a.kicad_sch": { symbols: [{ uuid: "u1", annotations: [{ path: "/", reference: "R1" }], fields: {} }, { uuid: "p1", annotations: [{ path: "/", reference: "#PWR01" }], fields: {} }] } },
  } as never;
  it("on the schematic: a part, a pin, a net; never a power symbol", () => {
    expect(markTarget(project, { type: "symbol", id: "u1" } as never)).toEqual({ target: "R1", kind: "part", text: "R1" });
    expect(markTarget(project, { type: "pin", id: "u1", pin: "2", path: "/" } as never)).toEqual({ target: "R1.2", kind: "pin", text: "R1 pin 2" });
    expect(markTarget(project, { type: "net", name: "VIN" })).toEqual({ target: "net:VIN", kind: "net", text: "VIN" });
    expect(markTarget(project, { type: "symbol", id: "p1" } as never)).toBeUndefined();
  });
  it("on the layout: a pad is its pin, a body its part, a track its net", () => {
    expect(layoutMarkTarget({ refdes: "U3", pad: "7", net: "SDA" })).toEqual({ target: "U3.7", kind: "pin", text: "U3 pin 7" });
    expect(layoutMarkTarget({ refdes: "U3" })).toEqual({ target: "U3", kind: "part", text: "U3" });
    expect(layoutMarkTarget({ net: "SDA" })).toEqual({ target: "net:SDA", kind: "net", text: "SDA" });
  });
});
