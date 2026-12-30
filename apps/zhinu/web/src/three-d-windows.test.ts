/** Which window has the page's keys (Qixi Q0089). */
import { afterEach, describe, expect, it, vi } from "vitest";
import { type AppKeys, onAppKey } from "./app-keys.ts";
import { threeDKeys, threeDWindows } from "./three-d-windows.ts";

const key = (k: string) => { const e = { key: k, ctrlKey: false, shiftKey: false, altKey: false, metaKey: false, target: null, defaultPrevented: false, preventDefault() { this.defaultPrevented = true; } }; return e as unknown as KeyboardEvent; };
const keys = (over: Partial<AppKeys> = {}): AppKeys => ({ keymap: { wire: ["w"], ink: ["d"] } as never, blocked: () => false, run: vi.fn(), notify: vi.fn(), ...over });

afterEach(() => { for (const id of ["view", "view:1", "sketch:a"]) threeDWindows.drop(id); threeDKeys.set(undefined); threeDWindows.active("schematic", false); });

describe("keys go to the window in front", () => {
  it("a 3D window in front takes its keys; a schematic's key does nothing behind it; the chat leaves them there", () => {
    const take = vi.fn((e: KeyboardEvent) => e.key === "f");
    threeDKeys.set({ busy: () => false, take });
    threeDWindows.putView("view", {});
    const k = keys();
    onAppKey(key("w"), k); // not in front yet
    expect(take).not.toHaveBeenCalled();
    expect(k.notify).toHaveBeenCalledOnce();
    threeDWindows.active("view", false);
    threeDWindows.active("chat", true);
    onAppKey(key("f"), k);
    onAppKey(key("w"), k);
    expect(take).toHaveBeenCalledTimes(2);
    expect(k.notify).toHaveBeenCalledOnce();
    onAppKey(key("d"), k); // the page's own still work
    expect(k.run).toHaveBeenCalledWith("ink");
    threeDWindows.active("schematic", false);
    onAppKey(key("w"), k);
    expect(k.notify).toHaveBeenCalledTimes(2);
  });
  it("a sketch in front, then closed; the window with the keys closed: the page has them again", () => {
    threeDWindows.putView("view", {});
    threeDWindows.putView("view:1", { cell: "lid" });
    threeDWindows.putSketch("sketch:a", { sketch: "a", item: "lid" });
    threeDWindows.active("view:1", false);
    threeDWindows.active("sketch:a", false);
    expect(threeDWindows.get()).toMatchObject({ view: "view:1", sketch: "sketch:a", keys: true });
    threeDWindows.drop("sketch:a");
    expect(threeDWindows.get()).toMatchObject({ view: "view:1", sketch: undefined, keys: false });
    threeDWindows.active("view:1", false);
    threeDWindows.drop("view:1");
    expect(threeDWindows.get()).toMatchObject({ view: "view", keys: false });
    threeDWindows.drop("view");
    expect(threeDWindows.any()).toBe(false);
  });
  it("a drawing has the keys as a sketch has; the library keeps the host there", () => {
    threeDWindows.putView("view", {});
    threeDWindows.putSketch("drawing:d", { sketch: "d", item: "" });
    threeDWindows.active("drawing:d", false);
    expect(threeDWindows.get()).toMatchObject({ sketch: "drawing:d", keys: true, sketches: { "drawing:d": { item: "" } } });
    threeDWindows.putOther("nl-library");
    threeDWindows.active("nl-library", false);
    // Its keys are the 3D window's, never the schematic's: undo after a part was placed takes that part back.
    expect(threeDWindows.get()).toMatchObject({ view: "view", sketch: undefined, keys: true });
    threeDWindows.active("schematic-1", false);
    expect(threeDWindows.get()).toMatchObject({ other: undefined, keys: false });
    threeDWindows.active("nl-library", false);
    threeDWindows.active("view", false);
    expect(threeDWindows.get()).toMatchObject({ view: "view", other: undefined, keys: true });
    threeDWindows.active("nl-library", false);
    // Without a 3D window they stay here too: undo then says so (embed.tsx) and touches nothing.
    for (const id of ["drawing:d", "view"]) threeDWindows.drop(id);
    expect(threeDWindows.get()).toMatchObject({ view: undefined, keys: true });
    expect(threeDWindows.any()).toBe(true);
    threeDWindows.drop("nl-library");
    expect(threeDWindows.any()).toBe(false);
    expect(threeDWindows.get().keys).toBe(false);
  });
});
