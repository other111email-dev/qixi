/**
 * Per-person preferences (D0035), e.g. hotkeys, kept by the session server so
 * the person's chat agent can read and change them. Stored in
 * ~/.config/zhinu/prefs.json (or $ZHINU_CONFIG_DIR), keyed by the person's id.
 */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { ACTION_IDS, checkAppKeymaps, checkCompanion, checkRecent, checkWorkspaceCells, checkLibraryPrefs, checkDockLayouts, checkPlotMouse, checkPythonPrefs, mergePythonPrefs, agentEditsDefault, type EditAction, normalizeCombo, type Prefs, SymbolStyle } from "@zhinu/core";

export class PrefsStore {
  private file: string;
  private all: Record<string, Prefs>;

  constructor(configDir = process.env.ZHINU_CONFIG_DIR ?? join(homedir(), ".config", "zhinu")) {
    this.file = join(configDir, "prefs.json");
    try {
      this.all = JSON.parse(readFileSync(this.file, "utf8")) as Record<string, Prefs>;
    } catch {
      this.all = {};
    }
  }

  /** What the person chose. `agentEdits` is filled with the server's default when they haven't (D0380). */
  get(person: string): Prefs {
    const p = this.all[person] ?? {};
    return p.agentEdits ? p : { ...p, agentEdits: agentEditsDefault() };
  }

  /** What nobody chose: the defaults, for an agent acting for no person (batch 40 q3). */
  defaults(): Prefs {
    return { agentEdits: agentEditsDefault() };
  }

  /** Only what the person chose, nothing filled in (for writing back). */
  private stored(person: string): Prefs {
    return this.all[person] ?? {};
  }

  /** Somebody was removed: their last cells go, so the next one of that name doesn't start on them. Other settings stay. */
  forget(who: (person: string) => boolean): void {
    let changed = false;
    for (const [person, p] of Object.entries(this.all)) {
      if (!who(person) || (!p.recent && !p.workspace)) continue;
      const { recent: _r, workspace: _w, ...rest } = p;
      this.all[person] = rest;
      changed = true;
    }
    if (changed) writeFileSync(this.file, `${JSON.stringify(this.all, null, 2)}\n`);
  }

  set(person: string, patch: Prefs): Prefs {
    const clean: Prefs = {};
    if (patch.keymap) {
      clean.keymap = {};
      for (const [action, keys] of Object.entries(patch.keymap)) {
        if (!ACTION_IDS.includes(action as EditAction)) throw new Error(`No action "${action}"`);
        clean.keymap[action as EditAction] = (keys ?? []).map(normalizeCombo);
      }
    }
    if (patch.toolbar !== undefined) clean.toolbar = !!patch.toolbar;
    if (patch.selectShape !== undefined) {
      if (!["lasso", "box"].includes(patch.selectShape)) throw new Error('selectShape is "lasso" or "box"');
      clean.selectShape = patch.selectShape;
    }
    if (patch.agentEdits !== undefined) {
      if (!["propose", "direct"].includes(patch.agentEdits)) throw new Error('agentEdits is "propose" or "direct"');
      clean.agentEdits = patch.agentEdits;
    }
    if (patch.agentLibraries !== undefined) {
      if (!["ask", "go"].includes(patch.agentLibraries)) throw new Error('agentLibraries is "ask" or "go"');
      clean.agentLibraries = patch.agentLibraries;
    }
    if (patch.claudeCodeMode !== undefined) {
      if (!["manual", "acceptEdits", "auto", "plan"].includes(patch.claudeCodeMode)) throw new Error('claudeCodeMode is "manual", "acceptEdits", "auto" or "plan"');
      clean.claudeCodeMode = patch.claudeCodeMode;
    }
    if (patch.page !== undefined) {
      if (!["infinite", "bounded"].includes(patch.page)) throw new Error('page is "infinite" or "bounded"');
      clean.page = patch.page;
    }
    if (patch.pinMarks !== undefined) {
      if (!["off", "hover", "always", "selected"].includes(patch.pinMarks)) throw new Error('pinMarks is "off", "hover" or "always"');
      clean.pinMarks = patch.pinMarks === "selected" ? "hover" : patch.pinMarks; // D0385's word (D0390)
    }
    if (patch.wikiIndexes !== undefined) {
      if (!["list", "tiles"].includes(patch.wikiIndexes)) throw new Error('wikiIndexes is "list" or "tiles"');
      clean.wikiIndexes = patch.wikiIndexes;
    }
    if (patch.markdownView !== undefined) {
      if (!["preview", "source"].includes(patch.markdownView)) throw new Error('markdownView is "preview" or "source"');
      clean.markdownView = patch.markdownView;
    }
    if (patch.talkSend !== undefined) {
      if (!["auto", "review"].includes(patch.talkSend)) throw new Error('talkSend is "auto" or "review"');
      clean.talkSend = patch.talkSend;
    }
    if (patch.libraryDims !== undefined) {
      if (typeof patch.libraryDims !== "boolean") throw new Error("libraryDims is true or false");
      clean.libraryDims = patch.libraryDims;
    }
    if (patch.footprintView !== undefined) {
      if (!["2d", "3d"].includes(patch.footprintView)) throw new Error('footprintView is "2d" or "3d"');
      clean.footprintView = patch.footprintView;
    }
    if (patch.simKeepRaw !== undefined) {
      const n = Number(patch.simKeepRaw);
      if (!Number.isInteger(n) || n < 0 || n > 10000) throw new Error("simKeepRaw is a whole number of runs, 0 (keep all) or more");
      clean.simKeepRaw = n;
    }
    if (patch.partViews !== undefined) {
      const v = patch.partViews;
      if (typeof v !== "object" || v === null) throw new Error("partViews is { hidden?, height? }");
      if (v.height !== undefined && !(Number.isFinite(Number(v.height)) && Number(v.height) >= 80 && Number(v.height) <= 2000)) throw new Error("partViews.height is 80 to 2000 px");
      clean.partViews = { ...(v.hidden !== undefined ? { hidden: !!v.hidden } : {}), ...(v.height !== undefined ? { height: Math.round(Number(v.height)) } : {}) };
    }
    // The grid behind the schematic and the 2D layout (batch 26 d15, D0471): each view on its own, merged.
    if (patch.gridBackground !== undefined) {
      const g = patch.gridBackground;
      if (typeof g !== "object" || g === null || Object.entries(g).some(([k, v]) => !["schematic", "layout"].includes(k) || typeof v !== "boolean")) throw new Error("gridBackground is { schematic?: true | false, layout?: true | false }");
      clean.gridBackground = { ...(g.schematic !== undefined ? { schematic: g.schematic } : {}), ...(g.layout !== undefined ? { layout: g.layout } : {}) };
    }
    if (patch.plotMouse !== undefined) clean.plotMouse = checkPlotMouse(patch.plotMouse);
    if (patch.python !== undefined) clean.python = checkPythonPrefs(patch.python);
    if (patch.agentInk !== undefined) {
      const a = patch.agentInk;
      if (a.playback !== undefined && !["live", "instant"].includes(a.playback)) throw new Error('agentInk.playback is "live" or "instant"');
      clean.agentInk = { ...(a.rough !== undefined ? { rough: !!a.rough } : {}), ...(a.playback ? { playback: a.playback } : {}), ...(a.hidden !== undefined ? { hidden: !!a.hidden } : {}) };
    }
    // Symbol style (D0331): the whole setting, replaced ({} clears it). It was dropped here until batch 14's e2e
    // ran, so Settings → Symbol style didn't stick and libraries.place never saw the person's style.
    if (patch.symbolStyle !== undefined) {
      const r = SymbolStyle.strict().safeParse(patch.symbolStyle);
      if (!r.success) throw new Error('symbolStyle is { symbols?: "ansi" | "iec", rails?: "arrow" | "bar", parts?: { <kind>: "ansi" | "iec" } }');
      clean.symbolStyle = r.data;
    }
    const cur = this.stored(person);
    // Other apps' keys (Niulang's; batch 11 item 9, D0256): checked, per app over what the person has.
    if (patch.keymaps !== undefined) clean.keymaps = checkAppKeymaps(patch.keymaps, cur.keymaps);
    // The companion (D0131): a patch over what the person has, checked whole.
    if (patch.companion !== undefined) clean.companion = checkCompanion(patch.companion, cur.companion);
    // Recently opened, per app (batch 16 item 12, D0361): each app in the patch replaces its list, others kept.
    if (patch.recent !== undefined) clean.recent = checkRecent(patch.recent, cur.recent);
    if (patch.exampleNews !== undefined) {
      const n = patch.exampleNews;
      if (typeof n !== "object" || n === null || Object.entries(n).some(([k, v]) => !k || k.length > 300 || !Number.isInteger(v) || v < 1)) throw new Error("exampleNews is { <key>: <version> }");
      clean.exampleNews = { ...cur.exampleNews, ...n };
    }
    if (patch.workspace !== undefined) clean.workspace = checkWorkspaceCells(patch.workspace, cur.workspace);
    // The library window's sizes and inputs mode (batch 18, Zhinü D0382): a patch over what the person has.
    if (patch.library !== undefined) clean.library = checkLibraryPrefs(patch.library, cur.library);
    // The dock layout per app and cell (batch 36 q2, D0520): a patch per cell over what the person has.
    if (patch.dockLayouts !== undefined) clean.dockLayouts = checkDockLayouts(patch.dockLayouts, cur.dockLayouts);
    const next: Prefs = { ...cur, ...clean, ...(clean.keymap ? { keymap: clean.keymap } : {}), ...(clean.agentInk ? { agentInk: { ...cur.agentInk, ...clean.agentInk } } : {}), ...(clean.partViews ? { partViews: { ...cur.partViews, ...clean.partViews } } : {}), ...(clean.gridBackground ? { gridBackground: { ...cur.gridBackground, ...clean.gridBackground } } : {}), ...(clean.python ? { python: mergePythonPrefs(cur.python, clean.python) } : {}) };
    this.all[person] = next;
    mkdirSync(join(this.file, ".."), { recursive: true });
    writeFileSync(this.file, `${JSON.stringify(this.all, null, 2)}\n`);
    // As get() says it (the default mode filled in): the answer goes to the person's windows as their prefs.
    return this.get(person);
  }
}
