import { resolveKeymap } from "@zhinu/core";
import { afterEach, describe, expect, it } from "vitest";
import { type AppKeys, onAppKey } from "./app-keys.ts";
import { views } from "./views.ts";

/** A keydown as the listener sees it (no DOM needed). */
const key = (k: string, mods: { ctrl?: boolean; alt?: boolean; shift?: boolean } = {}, target: unknown = null) => {
  const e = { key: k, ctrlKey: !!mods.ctrl, metaKey: false, altKey: !!mods.alt, shiftKey: !!mods.shift, repeat: false, target, defaultPrevented: false, preventDefault() { e.defaultPrevented = true; } };
  return e as unknown as KeyboardEvent & { defaultPrevented: boolean };
};
const app = (blocked = false) => {
  const ran: string[] = [], toasts: string[] = [];
  const k: AppKeys = { keymap: resolveKeymap(), blocked: () => blocked, run: (a) => void ran.push(a), notify: (t) => void toasts.push(t) };
  return { k, ran, toasts };
};

describe("app-wide hotkeys (next-batch item 16)", () => {
  afterEach(() => views.unmount("schematic-1"));

  it("does app-wide actions with no schematic open", () => {
    const { k, ran, toasts } = app();
    const e = key("?", { shift: true });
    onAppKey(e, k);
    onAppKey(key("f", { ctrl: true }), k);
    onAppKey(key("d"), k);
    expect(ran).toEqual(["help", "find", "ink"]);
    expect(e.defaultPrevented).toBe(true);
    expect(toasts).toEqual([]);
  });

  it("says to open a schematic for a schematic key, quietly for Esc / Delete / copy", () => {
    const { k, ran, toasts } = app();
    onAppKey(key("r"), k);
    onAppKey(key("Escape"), k);
    onAppKey(key("Delete"), k);
    onAppKey(key("c", { ctrl: true }), k);
    expect(ran).toEqual([]);
    expect(toasts).toHaveLength(1);
    expect(toasts[0]).toMatch(/open a schematic first/i);
  });

  it("sends schematic keys to the front schematic, whichever window they were pressed in", () => {
    const { k, ran, toasts } = app();
    const got: string[] = [];
    views.mount("schematic-1");
    views.setKeys("schematic-1", (e) => (got.push(e.key), true));
    const e = key("r");
    onAppKey(e, k);
    expect(got).toEqual(["r"]);
    expect(e.defaultPrevented).toBe(true);
    // App-wide keys never go to the view.
    onAppKey(key("?", { shift: true }), k);
    expect(got).toEqual(["r"]);
    expect(ran).toEqual(["help"]);
    expect(toasts).toEqual([]);
  });

  it("a schematic brought to the front takes the keys, also before it has mounted and when it mounts again (batch 44 fx1)", () => {
    const { k } = app();
    const got: string[] = [];
    const open = (id: string) => (views.mount(id), views.setKeys(id, () => (got.push(id), true)));
    open("schematic-1");
    views.activate("schematic-2"); // the dock puts the new window in front first, then it mounts
    onAppKey(key("a"), k);
    open("schematic-2");
    onAppKey(key("a"), k);
    views.unmount("schematic-2");
    open("schematic-2");
    onAppKey(key("a"), k);
    // Closed: the keys go to the one left.
    views.unmount("schematic-2");
    onAppKey(key("a"), k);
    expect(got).toEqual(["schematic-1", "schematic-2", "schematic-2", "schematic-1"]);
  });

  it("leaves keys alone while typing, in a dialog, or already used", () => {
    const { k, ran, toasts } = app();
    onAppKey(key("?", { shift: true }, { tagName: "TEXTAREA" }), k);
    onAppKey(key("r", {}, { tagName: "DIV", isContentEditable: true }), k);
    const used = key("?", { shift: true });
    used.preventDefault();
    onAppKey(used, k);
    onAppKey(key("?", { shift: true }), app(true).k);
    // A window that uses plain letters itself (the interconnect table's D) keeps them.
    onAppKey(key("d", {}, { tagName: "TR", closest: (s: string) => (s === "[data-own-keys]" ? {} : null) }), k);
    expect(ran).toEqual([]);
    expect(toasts).toEqual([]);
  });
});
