/**
 * Per-person preferences (D0035), e.g. hotkeys, kept by the session server so
 * the person's chat agent can read and change them. Stored in
 * ~/.config/zhinu/prefs.json (or $ZHINU_CONFIG_DIR), keyed by the person's id.
 */
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { ACTION_IDS, checkAppKeymaps, checkBomPrefs, checkCompanion, checkRecent, checkWorkspaceCells, checkLibraryPrefs, checkDockLayouts, checkPlotMouse, checkPythonPrefs, mergePythonPrefs, agentEditsDefault, type EditAction, TALK_WINDOWS, normalizeCombo, type Prefs, SymbolStyle, migratePrefs, PREFS_SCHEMA_VERSION, prefsNow } from "@zhinu/core";

export class PrefsStore {
  private file: string;
  private all: Record<string, Prefs>;
  private names: () => (id: string) => string;
  private backups: string;
  /** The file on disk still has the old shape, and no copy of it could be made: nothing is written before one is. */
  private unkept = false;

  /** `names`: gives a function from any name of a cell to its id, for one read of the knowledge base (Qixi Q0084). None: names stay as written. */
  constructor(configDir = process.env.ZHINU_CONFIG_DIR ?? join(homedir(), ".config", "zhinu"), names: () => (id: string) => string = () => (id) => id) {
    this.names = names;
    this.file = join(configDir, "prefs.json");
    try {
      this.all = JSON.parse(readFileSync(this.file, "utf8")) as Record<string, Prefs>;
    } catch {
      this.all = {};
    }
    this.backups = join(configDir, "backups");
    this.migrate();
  }

  /**
   * Settings from before Qixi Q0084 brought to today's (D0013): one Workspace list, cells by their id. The file as it
   * was is copied to `backups/` first, and the new one put in its place in one step, so stopping anywhere leaves either
   * the old or the new. A name of no cell here (another knowledge base's, a cell in the trash) stays as written.
   */
  private migrate(): void {
    const now: Record<string, Prefs> = {};
    let changed = false, idNow: ((id: string) => string) | undefined;
    for (const [person, p] of Object.entries(this.all)) {
      if (!p || typeof p !== "object") {
        now[person] = p; // damaged by hand: that one stays as it is, the others go on
        continue;
      }
      try {
        now[person] = migratePrefs(p, (id) => (idNow ??= this.names())(id));
      } catch {
        now[person] = p; // a file edited by hand into another shape: that person's stay as they are
      }
      changed ||= now[person] !== p;
    }
    if (!changed) return;
    this.all = now;
    this.unkept = true;
    try {
      this.write();
    } catch (e) {
      console.warn(`Qixi: settings are read in today's shape and left on disk as they were: ${(e as Error).message}`);
    }
  }

  /** The file as it was, copied to `backups/` (once per state). Throws when it can't be: then nothing may be written over it. */
  private keepOld(): void {
    try {
      mkdirSync(this.backups, { recursive: true });
      const was = readFileSync(this.file);
      for (let i = 1; ; i++) {
        const to = join(this.backups, `prefs-before-v${PREFS_SCHEMA_VERSION}${i > 1 ? `-${i}` : ""}.json`);
        if (existsSync(to) && !readFileSync(to).equals(was)) continue; // another state's: kept too
        if (!existsSync(to)) {
          copyFileSync(this.file, `${to}.tmp`);
          renameSync(`${to}.tmp`, to);
        }
        break;
      }
    } catch (e) {
      throw new Error(`The settings weren't saved: a copy of them as they were must go into ${this.backups} first, and it couldn't be made (${(e as Error).message})`);
    }
  }

  /** The whole file, put in place in one step: a stop while writing never leaves half of it. */
  private write(): void {
    if (this.unkept) this.keepOld();
    mkdirSync(join(this.file, ".."), { recursive: true });
    const tmp = `${this.file}.${process.pid}.tmp`;
    writeFileSync(tmp, `${JSON.stringify(this.all, null, 2)}\n`);
    renameSync(tmp, this.file);
    this.unkept = false;
  }

  /** Write `next`; when that fails, what is in memory is what was there before. */
  private put(next: Record<string, Prefs>): void {
    const was = this.all;
    this.all = next;
    try {
      this.write();
    } catch (e) {
      this.all = was;
      throw e;
    }
  }

  /** As `get`, with every cell in them under today's id: what a window or an agent is given. */
  cells(person: string): Prefs {
    return prefsNow(this.get(person), this.names());
  }

  /** What the person chose. `agentEdits` is filled with the server's default when they haven't (D0380). */
  get(person: string): Prefs {
    // QIXI_WELCOME=0: nobody is greeted (Qixi's own browser tests).
    const p = process.env["QIXI_WELCOME"] === "0" ? { ...this.all[person], welcomed: true } : (this.all[person] ?? {});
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
    const next = { ...this.all };
    let changed = false;
    for (const [person, p] of Object.entries(this.all)) {
      if (!who(person) || !p || (!p.recent && !p.workspace)) continue;
      const { recent: _r, workspace: _w, ...rest } = p;
      next[person] = rest;
      changed = true;
    }
    if (changed) this.put(next);
  }

  /** Somebody's account is deleted (Qixi Q0400): all their settings go, from the copies in `backups/` too. */
  erase(who: (person: string) => boolean): void {
    const without = (all: Record<string, Prefs>) => Object.fromEntries(Object.entries(all).filter(([person]) => !who(person)));
    if (Object.keys(this.all).some(who)) this.put(without(this.all));
    for (const n of existsSync(this.backups) ? readdirSync(this.backups).filter((x) => /^prefs-before-v.*\.json$/.test(x)) : []) {
      const file = join(this.backups, n);
      let all: Record<string, Prefs>;
      try {
        all = JSON.parse(readFileSync(file, "utf8")) as Record<string, Prefs>;
      } catch {
        continue; // damaged: it says nobody's settings to anybody
      }
      if (!all || typeof all !== "object" || !Object.keys(all).some(who)) continue;
      writeFileSync(`${file}.tmp`, `${JSON.stringify(without(all), null, 2)}\n`);
      renameSync(`${file}.tmp`, file);
    }
  }

  set(person: string, given: Prefs): Prefs {
    const touches = given.workspace ?? given.recent ?? given.dockLayouts, idNow = touches ? this.names() : (id: string) => id;
    // As sent when it isn't the shape we know: the checks below say what is wrong with it.
    let patch = given;
    try {
      if (touches) patch = prefsNow(given, idNow);
    } catch {
      /* said by the checks */
    }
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
    if (patch.secondReader !== undefined) {
      if (typeof patch.secondReader !== "string" || (patch.secondReader && !/^[a-z0-9][\w.:/@-]{0,99}$/i.test(patch.secondReader))) throw new Error('secondReader is a model id ("claude-sonnet-5-6"), or "" for none');
      clean.secondReader = patch.secondReader;
    }
    if (patch.documentTurn !== undefined) {
      if (typeof patch.documentTurn !== "boolean") throw new Error("documentTurn is true or false");
      clean.documentTurn = patch.documentTurn;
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
    if (patch.phoneMic !== undefined) {
      if (typeof patch.phoneMic !== "boolean") throw new Error("phoneMic is true or false");
      clean.phoneMic = patch.phoneMic;
    }
    if (patch.welcomed !== undefined) clean.welcomed = patch.welcomed === true;
    if (patch.clearTalk !== undefined) {
      const given: unknown = patch.clearTalk, ids = TALK_WINDOWS.map((w) => w.id);
      if (!Array.isArray(given) || given.some((x) => !ids.includes(x))) throw new Error(`clearTalk is a list of: ${ids.join(", ")}`);
      clean.clearTalk = ids.filter((id) => given.includes(id));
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
    const cur = touches ? prefsNow(this.stored(person), idNow) : this.stored(person);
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
    if (patch.bom !== undefined) clean.bom = checkBomPrefs(patch.bom, cur.bom);
    // The dock layout per app and cell (batch 36 q2, D0520): a patch per cell over what the person has.
    if (patch.dockLayouts !== undefined) clean.dockLayouts = checkDockLayouts(patch.dockLayouts, cur.dockLayouts);
    const next: Prefs = { ...cur, ...clean, schemaVersion: PREFS_SCHEMA_VERSION, ...(clean.keymap ? { keymap: clean.keymap } : {}), ...(clean.agentInk ? { agentInk: { ...cur.agentInk, ...clean.agentInk } } : {}), ...(clean.partViews ? { partViews: { ...cur.partViews, ...clean.partViews } } : {}), ...(clean.gridBackground ? { gridBackground: { ...cur.gridBackground, ...clean.gridBackground } } : {}), ...(clean.python ? { python: mergePythonPrefs(cur.python, clean.python) } : {}) };
    this.put({ ...this.all, [person]: next });
    // As get() says it (the default mode filled in): the answer goes to the person's windows as their prefs.
    return this.cells(person);
  }
}
