/**
 * Settings, the model behind the window (batch 12 item 13, Zhinü D0295, D0296; Niulang D0047): sections in a
 * list you can search, and for every setting **who it applies to**, said in words. No React here, so the
 * search and the scope words are tested on their own (model.test.ts).
 *
 * Where each kind of setting is kept (nothing new is kept in the browser beyond what Zhinü D0032 already
 * keeps there):
 *  - "browser": this browser only (localStorage): the theme, the key strip shown or hidden, the info panel's
 *    default fields;
 *  - "person": you, on the computer the session runs on (the session's prefs, `prefs.set`, keyed by your
 *    handle): keys, selection shape, the companion, agents' ink: every browser and both tools see the same;
 *  - "computer": the computer the session runs on, for everyone using it (`chat.configure`, `voice.configure`
 *    in ~/.config/zhinu): the chat model, the image model, speech to text;
 *  - "kb": everyone who opens this knowledge base (its `_kb/` files): add-ons, the parts policy ("workspace" before D0467).
 */

export type SettingScope = "browser" | "person" | "computer" | "kb" | "design";

/** What each scope means, in words (a badge next to every setting, D0296). */
export const SCOPE_WORDS: Record<SettingScope, { label: string; title: string }> = {
  browser: { label: "You, in this browser", title: "Kept in this browser only: another browser or computer has its own." },
  person: { label: "You, on this computer", title: "Your preferences on the computer the session runs on: every browser you use with it, in Zhinü and Niulang alike. The chat agent can read and change them for you." },
  computer: { label: "Everyone using this computer", title: "Kept on the computer the session runs on (~/.config/zhinu): everyone who connects to it gets the same." },
  kb: { label: "Everyone in this knowledge base", title: "Kept in the knowledge base's _kb folder: everyone who opens this knowledge base, on any computer, gets the same." },
  /** Zhinü batch 14 (D0331): saved with the open design, for everyone who opens it; changed by an undoable command. */
  design: { label: "This cell", title: "Saved with the open cell (its files): everyone who opens it gets the same. A change is one undo step." },
};

/** The right a change needs (Zhinü D0069), in words, when the person doesn't have it. */
export const NEEDS_WORDS = { admin: "Engineers change this.", edit: "Engineers change this." } as const;

/** One entry of the left list. */
export interface SectionInfo {
  id: string;
  title: string;
  /** Words it is found by: its settings' names and their synonyms. */
  words: readonly string[];
}

const norm = (s: string) => s.toLowerCase().normalize("NFKD").replace(/[̀-ͯ]/g, "");

/**
 * The sections a search finds, in their order: every word typed must be part of a word of the section's title
 * or its words (so "key" finds "hotkeys" and "keys", "mod" finds "model"). Empty: all of them.
 */
export function searchSections<S extends SectionInfo>(sections: readonly S[], query: string): S[] {
  const typed = norm(query).split(/\s+/).filter(Boolean);
  if (!typed.length) return [...sections];
  return sections.filter((s) => {
    const words = norm([s.title, ...s.words].join(" ")).split(/[^a-z0-9+]+/).filter(Boolean);
    return typed.every((t) => words.some((w) => w.includes(t)));
  });
}

/** The section shown: the asked-for one if the search still finds it, else the first found. */
export function shownSection<S extends SectionInfo>(found: readonly S[], asked: string | undefined): S | undefined {
  return found.find((s) => s.id === asked) ?? found[0];
}

/** The old window id ("features") opens Settings at its Add-ons section (Zhinü D0295: links and agent tools keep working). */
export const SETTINGS_ALIASES: Record<string, { window: "settings"; section?: string }> = {
  features: { window: "settings", section: "addons" },
  settings: { window: "settings" },
  // The Server page took People and devices in where people sign in (Q0082): one id.
  server: { window: "settings", section: "people" },
  // One's own has a window of its own (Q0300); the section leads there.
  kbs: { window: "settings", section: "account" },
  about: { window: "settings", section: "about" },
  licenses: { window: "settings", section: "about" },
  // Qixi's own licence and source (Q0056) are on About too.
  license: { window: "settings", section: "about" },
  source: { window: "settings", section: "about" },
};

/** The ids of the sections both tools have, in this order (each tool adds its own between them). */
export const SECTION_ORDER = ["addons", "agents-ask", "chat", "parts-policy", "hotkeys", "display", "companion", "kb", "session-map", "usage", "about"] as const;

/**
 * The section someone asked Settings to show (a button elsewhere, an agent's open_tab, the old Features id):
 * the open window switches to it, a window opened next starts there. Plain module state, one per page.
 */
let askedSection: { section?: string } = {};
const sectionSubs = new Set<() => void>();
export const settingsSection = {
  /** A new object on every ask, so asking for the same section again switches back to it. */
  get: (): { section?: string } => askedSection,
  ask(section: string | undefined): void {
    const s = section ? (SETTINGS_ALIASES[section]?.section ?? section) : undefined;
    askedSection = s ? { section: s } : {};
    for (const f of sectionSubs) f();
  },
  subscribe(f: () => void): () => void {
    sectionSubs.add(f);
    return () => void sectionSubs.delete(f);
  },
};
