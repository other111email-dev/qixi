/**
 * Commands by their words (D0262, amending D0035): every action a window offers, registered here once,
 * is what the optional **key strip** shows for the current situation (words + keys, 6–8 of them) and what
 * the hotkey index (`?`, which find a command folded into: D0373) searches by words and synonyms.
 * Ben, 2026-11-26: "take a break from traditional cad ui which has overwhelming amount of buttons", and on
 * keys: "i doubt people will use everything, it'll start becoming like emacs lol". So: common actions get a
 * key, the long tail lives here and in the chat, never in a toolbar.
 *
 * A window registers its commands while it's open (`registerCommands` returns the unregister), and says
 * which situation it's in (`setSituation("layout.selected")`); a command lists the situations whose strip
 * shows it (`strip`), in order. Shared by Zhinü and Niulang (one look, D0222).
 */
import { kbAddress } from "@zhinu/core/kb-address";
import { useEffect, useState, useSyncExternalStore } from "react";

export interface CommandDef {
  /** Unique: "<window>.<action>", e.g. "layout.rotate". */
  id: string;
  /** Words people say: "Rotate", "Flip to the other side". */
  title: string;
  /** Synonyms find-a-command also matches ("zone", "plane" for pour). */
  words?: string[];
  /** The app's keymap action it does, when its id doesn't say it ("view.mateKeep" → keepProposal): the hotkey index rebinds its key (D0373). */
  action?: string;
  /** The key as the keymap has it ("r", "ctrl+enter"); shown, not listened to (the window's own keys do that). */
  key?: string;
  /** The window it belongs to, shown beside it ("Layout", "Schematic"). */
  where: string;
  /** Situations whose strip shows it, e.g. ["layout.idle", "layout.selected"]. */
  strip?: string[];
  /**
   * What the command is for: `view` looks at or checks the thing (drawing, section, see through, measure, fit view, play);
   * `build` changes it (modelling forms, patterns, mates, booleans). A window can declare **look-only strips**
   * (`setLookOnlyStrips`): there only `view` commands show, and a command with no `kind` doesn't, so an add-on's new
   * command can't land on the idle strip by accident (Niulang D0189). In-tool strips (a form, edges picked, a mate
   * proposal's Keep / Drop) aren't look-only and show their build commands as before. Keys, the hotkey index and the
   * agent's tools are never affected.
   */
  kind?: "view" | "build";
  /** Short word for the strip, when the title is long ("Keep all" for "Keep the agent's proposed placement"). */
  short?: string;
  /**
   * Off the strip for now, while there's nothing for it (Niulang D0194: "Review" shows only after an agent changed the
   * open item). Unlike `disabled` it isn't greyed there; the hotkey index still lists it.
   */
  hidden?: () => boolean;
  /** Not in a phone's Tools menu, which is for what is done with a finger; its key and "Keys and commands" still have it. */
  notOnPhone?: boolean;
  /** The strip's Draw: on a narrow phone it comes first, before what the strip is about, so it's in reach without scrolling (batch 50 item 14). */
  draws?: boolean;
  /** Not available now: the reason, shown greyed ("PCB only", "Select parts first"). */
  disabled?: () => string | false | undefined;
  /** Pressed several times in a row (rotate, one layer up): a phone's Tools menu stays open for it. */
  again?: boolean;
  /** Marks it as the active tool on the strip. */
  active?: () => boolean;
  run(): void;
}

const all = new Map<string, CommandDef>();
let situation = "";
let version = 0;
const listeners = new Set<() => void>();
const changed = () => {
  version++;
  for (const l of listeners) l();
};

/** Register commands while a window is open; returns the unregister. Later registrations of an id win. */
export function registerCommands(defs: CommandDef[]): () => void {
  for (const d of defs) all.set(d.id, d);
  changed();
  return () => {
    for (const d of defs) if (all.get(d.id) === d) all.delete(d.id);
    changed();
  };
}

export const commands = (): CommandDef[] => [...all.values()];
export const commandById = (id: string): CommandDef | undefined => all.get(id);
/** Run a command by id (the strip, find-a-command, tests). False when it's missing or disabled. */
export function runCommand(id: string): boolean {
  const c = all.get(id);
  if (!c || c.disabled?.()) return false;
  c.run();
  return true;
}

/** What the person is doing, for the strip ("layout.idle", "layout.selected", "schematic"). */
export function setSituation(s: string): void {
  if (s === situation) return;
  situation = s;
  changed();
}
export const currentSituation = () => situation;
/** Ask the strip to redraw (an `active` or `disabled` answer changed). */
export const commandsChanged = changed;

const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => void listeners.delete(l);
};
/** Re-render on any change; returns a version number. */
export function useCommandsVersion(): number {
  return useSyncExternalStore(subscribe, () => version, () => version);
}

const lookOnly = new Set<string>();
/** Situations whose strip is for looking and checking only: `kind: "view"` commands alone show there (see `CommandDef.kind`). */
export function setLookOnlyStrips(situations: string[]): void {
  for (const s of situations) lookOnly.add(s);
  changed();
}

/** The strip's entries for a situation, in the order of their `strip` lists' registration. */
export function stripFor(s: string): CommandDef[] {
  const look = lookOnly.has(s);
  return [...all.values()].filter((c) => c.strip?.includes(s) && (!look || c.kind === "view") && !c.hidden?.());
}

const norm = (t: string) => t.toLowerCase().normalize("NFKD").replace(/[̀-ͯ]/g, "");

/**
 * Find-a-command's ranking: every query word must start a word of the title or a synonym (or be in it);
 * a title that starts with the first word, and the current window's own commands, count the same (so in the
 * layout editor "turn" finds Rotate before Settings' "Turn add-ons on or off"; batch-12 merge), then shorter titles.
 */
export function searchCommands(q: string, list: CommandDef[] = commands(), here?: string): CommandDef[] {
  const terms = norm(q).split(/\s+/).filter(Boolean);
  if (!terms.length) return [...list].sort((a, b) => (a.where === here ? 0 : 1) - (b.where === here ? 0 : 1) || a.title.localeCompare(b.title));
  const scored: { c: CommandDef; s: number }[] = [];
  for (const c of list) {
    const hay = norm([c.title, c.short ?? "", ...(c.words ?? []), c.where].join(" "));
    const words = hay.split(/[^a-z0-9+]+/).filter(Boolean);
    let s = 0;
    let ok = true;
    for (const t of terms) {
      if (words.some((w) => w.startsWith(t))) s += 2;
      else if (hay.includes(t)) s += 1;
      else ok = false;
    }
    if (!ok) continue;
    if (norm(c.title).startsWith(terms[0]!)) s += 3;
    if (c.where === here) s += 3;
    if (c.disabled?.()) s -= 2;
    scored.push({ c, s });
  }
  return scored.sort((a, b) => b.s - a.s || a.c.title.length - b.c.title.length).map((x) => x.c);
}

// ---- The strip's visibility: per person in this browser (D0032's per-browser display settings) ----

const HIDE_KEY = "qixi.keyStrip.hidden";
let hidden: boolean | undefined;
const stripListeners = new Set<() => void>();
export function keyStripHidden(): boolean {
  if (hidden === undefined) {
    try {
      hidden = globalThis.localStorage?.getItem(HIDE_KEY) === "1";
    } catch {
      hidden = false;
    }
  }
  return hidden;
}
/** Hide or bring back the key strip (its ✕, the hotkey index, Settings). */
export function setKeyStripHidden(h: boolean): void {
  hidden = h;
  try {
    globalThis.localStorage?.setItem(HIDE_KEY, h ? "1" : "0");
  } catch {
    /* private window: for this page only */
  }
  for (const l of stripListeners) l();
}
export function useKeyStripHidden(): boolean {
  const [h, setH] = useState(keyStripHidden);
  useEffect(() => {
    const l = () => setH(keyStripHidden());
    stripListeners.add(l);
    return () => void stripListeners.delete(l);
  }, []);
  return h;
}

// ---- Opening the hotkey index (D0373: find a command folded into it) -----------------------------

const openers = new Set<(q?: string) => void>();
/** Open the hotkey index (`?`, the strip's `?`), with words already typed when given ("align"). */
export function openHotkeyIndex(query?: string): void {
  for (const o of openers) o(query);
}
/** The app that shows the index listens here. */
export function onOpenHotkeyIndex(f: (q?: string) => void): () => void {
  openers.add(f);
  return () => void openers.delete(f);
}
/** Before D0373: find a command's own dialog. Now the hotkey index; kept so callers from before still work. */
export const openFindCommand = openHotkeyIndex;
export const onOpenFindCommand = onOpenHotkeyIndex;

/**
 * Whether this page is served by the Qixi server, which has both apps (Zhinü at /, Niulang at /niulang/): it marks
 * every answer with `x-qixi-server` (Zhinü D0251). Zhinü's or Niulang's own dev server alone has only one app.
 */
let qixiServed: Promise<boolean> | undefined;
export function servedByQixi(): Promise<boolean> {
  return (qixiServed ??= fetch(kbAddress("/api/whoami"), { method: "HEAD", cache: "no-store" }).then((r) => r.headers.get("x-qixi-server") === "1", () => false));
}

/**
 * "Open Niulang" in Zhinü's hotkey index, "Open Zhinü" in Niulang's (Qixi Q0051): the other app in its own window
 * (the desktop app makes one, a browser a new tab). Registered only when the page comes from the Qixi server.
 * Returns the unregister.
 */
export function registerOtherAppCommand(app: "zhinu" | "niulang"): () => void {
  let off: (() => void) | undefined;
  let live = true;
  void servedByQixi().then((yes) => {
    if (!yes || !live) return;
    const other = app === "zhinu"
      ? { id: "qixi.openNiulang", title: "Open Niulang", words: ["niulang", "牛郎", "mechanical", "cad", "3d", "enclosure", "other app"], path: "/niulang/" }
      : { id: "qixi.openZhinu", title: "Open Zhinü", words: ["zhinu", "zhinü", "织女", "schematic", "electronics", "circuit", "other app"], path: "/" };
    off = registerCommands([{ id: other.id, title: other.title, words: other.words, where: "Qixi", kind: "view", run: () => void window.open(new URL(kbAddress(other.path), location.origin).href, "_blank", "noopener") }]);
  });
  return () => {
    live = false;
    off?.();
  };
}
