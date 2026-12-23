/** Settings in the hotkey index (D0295): the session map's entry (batch 22 O, D0437; review b22). */
import { describe, expect, it } from "vitest";
import { settingsCommands } from "./commands.ts";
import { settingsSection } from "./model.ts";

describe("settings commands", () => {
  it("a Session map entry opens Settings at the map, hidden while the add-on is off; none unless asked for", () => {
    let on = true;
    let opened = 0;
    const cmds = settingsCommands(() => opened++, { sessionMap: () => on });
    const map = cmds.find((c) => c.id === "settings.sessionMap")!;
    expect(map.title).toBe("Session map");
    expect(map.hidden?.()).toBe(false);
    map.run();
    expect(opened).toBe(1);
    expect(settingsSection.get().section).toBe("session-map");
    on = false;
    expect(map.hidden?.()).toBe(true);
    // Niulang has its own key (Ctrl+Alt+S) in the index: no second entry there.
    expect(settingsCommands(() => undefined).some((c) => c.id === "settings.sessionMap")).toBe(false);
  });

  it("About and licences opens Settings at About; 'about' and 'licenses' are names for it (batch 39 n3)", () => {
    let opened = 0;
    const about = settingsCommands(() => opened++).find((c) => c.id === "settings.about")!;
    expect(about.words).toContain("licenses");
    about.run();
    expect(opened).toBe(1);
    expect(settingsSection.get().section).toBe("about");
    settingsSection.ask("licenses");
    expect(settingsSection.get().section).toBe("about");
    settingsSection.ask(undefined);
  });

  it("Qixi's licence and source are found under About too (Q0056)", () => {
    const about = settingsCommands(() => undefined).find((c) => c.id === "settings.about")!;
    for (const w of ["agpl", "license", "licence", "source"]) expect(about.words).toContain(w);
  });
});
