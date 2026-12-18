/** Settings' model (Zhinü D0295, D0296): the search, the section shown, the scope words, asking for a section. */
import { describe, expect, it } from "vitest";
import { SCOPE_WORDS, searchSections, settingsSection, shownSection } from "./model.ts";

const S = [
  { id: "addons", title: "Add-ons", words: ["features", "modules"] },
  { id: "chat", title: "Chat and models", words: ["model", "voice", "images"] },
  { id: "hotkeys", title: "Hotkeys", words: ["keys", "key strip", "shortcuts"] },
];

describe("Settings", () => {
  it("finds sections by any part of their words, every word typed, ignoring case and accents", () => {
    expect(searchSections(S, "").map((s) => s.id)).toEqual(["addons", "chat", "hotkeys"]);
    expect(searchSections(S, "key").map((s) => s.id)).toEqual(["hotkeys"]);
    expect(searchSections(S, "FEAT").map((s) => s.id)).toEqual(["addons"]);
    expect(searchSections(S, "mod").map((s) => s.id)).toEqual(["addons", "chat"]);
    expect(searchSections(S, "key strip").map((s) => s.id)).toEqual(["hotkeys"]);
    expect(searchSections(S, "voice keys")).toEqual([]);
    expect(searchSections([{ id: "x", title: "Zhinü", words: [] }], "zhinu").length).toBe(1);
  });

  it("shows the asked-for section while the search finds it, else the first found", () => {
    expect(shownSection(S, "chat")?.id).toBe("chat");
    expect(shownSection(searchSections(S, "key"), "chat")?.id).toBe("hotkeys");
    expect(shownSection([], "chat")).toBeUndefined();
  });

  it("says who each kind of setting applies to, in words", () => {
    expect(Object.values(SCOPE_WORDS).map((w) => w.label)).toEqual(["You, in this browser", "You, on this computer", "Everyone using this computer", "Everyone in this knowledge base", "This cell"]);
  });

  it("asking for the old Features id asks for Add-ons; asking again gives a new value so the window switches back", () => {
    const seen: (string | undefined)[] = [];
    const off = settingsSection.subscribe(() => seen.push(settingsSection.get().section));
    const before = settingsSection.get();
    settingsSection.ask("features");
    const first = settingsSection.get();
    settingsSection.ask("features");
    expect(settingsSection.get()).not.toBe(first);
    expect(first).not.toBe(before);
    settingsSection.ask(undefined);
    off();
    expect(seen).toEqual(["addons", "addons", undefined]);
  });
});
