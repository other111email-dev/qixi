/**
 * Ink and whiteboards kept in the knowledge base, with no design open (D0224 §3, D0226). Niulang has no
 * Zhinü design, only a knowledge base, so these live in the workspace itself:
 *
 *  - ink, one file per space: `chat/ink/<name>.json` (D0460: raw conversation, in `chat/`); the file names the
 *    item the space is about (`item`: a node id, e.g. a Niulang item's), which is what "ink on this item" filters on;
 *  - whiteboards: a view of the item's cell, `<cell>/views/whiteboard/<name>.json` (Qixi Q0031, kbSchemaVersion 17;
 *    `chat/whiteboards/<name>.json` naming the item before). Written here directly (whole file, then renamed), not as
 *    knowledge base nodes: no `kind`, so two cells copied from one another may share board ids (D0468).
 * Before kbSchemaVersion 3 these were `ink/` and `whiteboards/` at the top or in the item's folder; the root layout
 * migration (kb-host root-layout.ts) moves them, and boards still in an old place are listed until it has run.
 *
 * Every write goes through `@zhinu/kb-host`'s `writeNodeAlone` (its own checks, ownership, metrics: D0108, D0111; the
 * whole knowledge base isn't opened for a stroke, Qixi Q0107), which
 * stamps the node's provenance from the caller; each ink mark, stroke and whiteboard shape also says who
 * drew it (D0016, D0128), stamped here from the connection's actor, never from what the client sent.
 * Removing a file (a whiteboard) is a plain delete: a node write has no delete.
 */
import { createHash, randomUUID } from "node:crypto";
import { existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, renameSync, rmdirSync, unlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import {
  ACROSS_ID, ACROSS_MAX_BYTES, acrossContent, acrossFileName, acrossIdOfFileName, acrossPlaces, type Actor, cellWhiteboardFile, cellWhiteboardOf, InkAcross, inkAcrossText, isAcrossFileName, parseInkAcrossFile, InkSpace, inkSpaceKey, InkWorld, KB_INK_SCHEMA_VERSION, type KbInk, type KbInkFile, type KbWhiteboard, type Methods,
  parseKbInkFile, SketchShape, Stroke, type StrokeAuthor, whiteboardFileName,
} from "@zhinu/core";
import { CHAT_DIR, CHAT_INK_DIR, own, PROJECTS_DIR, WHITEBOARD_VIEW_DIR } from "@zhinu/kb";
import { cellIndex, openKb, untilFresh, writeNodeAlone } from "@zhinu/kb-host";
import { moveToTrash, whoOf } from "./trash.ts";
import { writerOf } from "./units.ts";

type KbInkMethod = Extract<keyof Methods, `kb.ink.${string}` | `kb.whiteboard.${string}`>;
export type KbInkHandlers = { [M in KbInkMethod]: (params: Methods[M]["params"], actor: Actor) => Promise<Methods[M]["result"]> };

const hash = (s: string, n = 12) => createHash("sha256").update(s).digest("hex").slice(0, n);
const slug = (s: string) => s.toLowerCase().normalize("NFKD").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 48) || "ink";
/** A whiteboard's file name: its name, made safe (as a design's whiteboards, D0142). */
const fileName = whiteboardFileName;
const dirOf = (p: string) => (p.includes("/") ? p.slice(0, p.lastIndexOf("/")) : "");

export const authorOf = (a: Actor): StrokeAuthor => (a.kind === "human" ? { kind: "human", id: a.id } : { kind: "agent", id: a.id, model: a.model });
/** The id a person or agent shows up as in `by` (as `writerOf`: an agent by its model). */
const byOf = (a: Actor) => (a.kind === "human" ? a.id : a.model);

/** The node id of a space's ink file: from its key, so the same space always finds the same file. */
export const inkNodeId = (space: string) => `ink-${hash(space)}`;

/** How many erased strokes across places a server remembers the stamps of (batch 35 fix A: undo after erase). */
export const ACROSS_REMEMBER = 500;
type AcrossStamps = Pick<InkAcross, "by" | "at" | "origin" | "editedBy" | "editedAt"> & { author?: StrokeAuthor; content: string };

/** The nodes kb-ink looks up: by id, their kind, file and parent (from a worker thread in the session, Qixi Q0054). */
export type InkIndex = (root: string) => Promise<Record<string, { kind: string; path: string; parent?: string }>>;

export function kbInkHandlers(workspace: () => string | undefined, nodesOf?: InkIndex): KbInkHandlers {
  /**
   * Who drew the strokes across places erased in this server's life, and when (last ACROSS_REMEMBER, by knowledge
   * base and id): undo puts the same stroke back, and it is still theirs (D0016), not the undoer's.
   */
  const erased = new Map<string, AcrossStamps>();
  const remember = (key: string, s: AcrossStamps) => {
    erased.delete(key);
    erased.set(key, s);
    while (erased.size > ACROSS_REMEMBER) erased.delete(erased.keys().next().value!);
  };
  /**
   * One write to a place's ink file at a time. Each reads the file, waits, and writes all of it back: two at once, and
   * the later one put back what the earlier had changed (batch 46 item 1: ink that had followed its part was moved back
   * by the write of the mark beside it, and a stroke drawn right after another could be lost).
   */
  const writing = new Map<string, Promise<unknown>>();
  function inTurn<T>(space: string, write: () => Promise<T>): Promise<T> {
    const k = `${workspace() ?? ""}\u0000${space}`;
    const mine = (writing.get(k) ?? Promise.resolve()).then(write, write);
    writing.set(k, mine);
    const done = () => { if (writing.get(k) === mine) writing.delete(k); };
    mine.then(done, done);
    return mine;
  }
  const root = () => {
    const w = workspace();
    if (!w) throw new Error("Ink and whiteboards with no cell open are kept in the knowledge base; this server has none");
    return w;
  };
  const index = async () => ({ nodes: nodesOf ? await nodesOf(root()) : (await openKb(root())).index.nodes });

  /** The folder of the item a space or whiteboard is about: the folder of the node with that id. */
  async function itemFolder(item: string | undefined): Promise<string> {
    if (!item) return "";
    const n = own((await index()).nodes, item);
    if (!n) throw new Error(`No item "${item}" in this knowledge base`);
    return dirOf(n.path);
  }

  /** `from`: the file's text the node was made from (none: a new file). If it is another by now, `FileChanged`: made again. */
  async function write(path: string, node: Record<string, unknown>, actor: Actor, from: string | undefined) {
    const r = await writeNodeAlone(root(), { path, node }, writerOf(actor), from);
    if (!r.written) throw new Error(r.message);
    return r;
  }

  /** An item that doesn't exist is an error. A cell is looked up among the cells, not in the index of everything (Q0107). */
  async function itemIsThere(item: string): Promise<void> {
    if (!cellIndex(root()).some((c) => c.id === item)) await itemFolder(item);
  }

  /** Where a place's ink file is made. */
  const inkPath = (space: string) => `${CHAT_INK_DIR}/${slug(space)}-${hash(space, 6)}.json`;
  /**
   * Ink files that aren't in `chat/ink/` (put elsewhere by hand; normally none), as the index last had them: looked for
   * once, and again at every `kb.ink.list`. Not at every stroke, for each view of a part is a new place with no file yet.
   */
  let elsewhere: { root: string; paths: Promise<string[]> } | undefined;
  const lookElsewhere = (nodes: ReturnType<typeof index>) => {
    const paths = nodes.then((i) => Object.values(i.nodes).filter((n) => n.kind === "ink" && !n.parent && dirOf(n.path) !== CHAT_INK_DIR).map((n) => n.path));
    const mine = { root: root(), paths };
    elsewhere = mine;
    paths.catch(() => { if (elsewhere === mine) elsewhere = undefined; });
    return paths;
  };
  /** The ink file of a space, if any: where it is, its text and what it holds. */
  async function inkFile(space: string): Promise<{ path: string; text: string; file: KbInkFile } | undefined> {
    const r = root();
    const read = (path: string) => {
      let text: string, raw: { kind?: unknown; id?: unknown };
      try {
        text = readFileSync(join(r, path), "utf8");
        raw = JSON.parse(text);
      } catch {
        return undefined; // none there, or not JSON (a write to it is refused then)
      }
      return raw?.kind === "ink" && raw.id === inkNodeId(space) ? { path, text, file: parseKbInkFile(raw) } : undefined;
    };
    const here = () => {
      const made = read(inkPath(space));
      if (made) return made;
      // Under another name in the same folder: the name's end says the place.
      let names: string[] = [];
      try {
        names = readdirSync(join(r, CHAT_INK_DIR));
      } catch {
        // no folder yet
      }
      const end = `-${hash(space, 6)}.json`;
      for (const n of names) {
        const f = n.endsWith(end) ? read(`${CHAT_INK_DIR}/${n}`) : undefined;
        if (f) return f;
      }
      return undefined;
    };
    const f = here();
    if (f) return f;
    for (const path of await (elsewhere?.root === r ? elsewhere.paths : lookElsewhere(index()))) {
      const f = read(path);
      if (f) return f;
    }
    return here(); // as it is now: that look may have waited
  }

  /**
   * The folder strokes across places are kept in, `chat/ink/`: undefined when it isn't there, or when it or `chat/`
   * is a symbolic link or not a folder (never read or written through). `make` creates it.
   */
  function acrossDir(make = false): string | undefined {
    const r = root();
    for (const d of [CHAT_DIR, CHAT_INK_DIR]) {
      const abs = join(r, d);
      let st;
      try {
        st = lstatSync(abs);
      } catch {
        if (!make) return undefined;
        mkdirSync(abs);
        st = lstatSync(abs);
      }
      if (st.isSymbolicLink() || !st.isDirectory()) {
        if (make) throw new Error(`${d} isn't a folder (a symbolic link or a file): strokes across windows aren't kept through it`);
        return undefined;
      }
    }
    return join(r, CHAT_INK_DIR);
  }
  /** What is at a stroke's file: nothing, a plain file (its stroke, or none when it doesn't parse), or something else. */
  function acrossAt(id: string): { kind: "none" } | { kind: "file"; a: InkAcross | undefined } | { kind: "other" } {
    const dir = acrossDir();
    if (!dir) return { kind: "none" };
    const path = join(dir, acrossFileName(id));
    let st;
    try {
      st = lstatSync(path);
    } catch {
      return { kind: "none" };
    }
    if (!st.isFile()) return { kind: "other" };
    if (st.size > ACROSS_MAX_BYTES) return { kind: "file", a: undefined };
    try {
      const a = parseInkAcrossFile(readFileSync(path, "utf8"));
      // A file holding another id than its name says isn't this stroke (batch 35 fix A).
      return { kind: "file", a: a && a.id === id ? a : undefined };
    } catch {
      return { kind: "file", a: undefined };
    }
  }
  /** A stroke across places by id, if its file is there and is one (a plain file, our format, its own id). */
  function acrossRead(id: string): InkAcross | undefined {
    const r = acrossAt(id);
    return r.kind === "file" ? r.a : undefined;
  }
  /** Every stroke across places, oldest first. */
  function acrossAll(): InkAcross[] {
    const dir = acrossDir();
    if (!dir) return [];
    let names: string[];
    try {
      names = readdirSync(dir).filter(isAcrossFileName);
    } catch {
      return [];
    }
    return names.flatMap((n) => acrossRead(acrossIdOfFileName(n)!) ?? []).sort((a, b) => a.at.localeCompare(b.at) || a.id.localeCompare(b.id));
  }
  const isAuthor = (a: Pick<InkAcross, "by" | "origin">, actor: Actor) => a.by === byOf(actor) && a.origin === (actor.kind === "human" ? "human" : "ai");


  // ---- Whiteboards: a view of a cell (Qixi Q0031). ----
  const lstatOrUndefined = (p: string) => {
    try {
      return lstatSync(p);
    } catch {
      return undefined;
    }
  };
  type ViewBoard = { cell: string; file: string; board: Record<string, unknown> & { id: string; name: string; strokes: unknown[]; shapes: unknown[] }; provenance?: Record<string, unknown> };
  /**
   * Whether a cell's whiteboard view folder may be read and written (batch 35 fix W 3): `<cell>/views` and
   * `<cell>/views/whiteboard` each missing or a real folder, never a symbolic link (that would send boards outside the cell).
   */
  function viewSafe(cell: string): boolean {
    for (const p of [join(root(), cell, "views"), join(root(), cell, WHITEBOARD_VIEW_DIR)]) {
      const st = lstatOrUndefined(p);
      if (st && (st.isSymbolicLink() || !st.isDirectory())) return false;
    }
    return true;
  }
  /** A cell's boards (`<cell>/views/whiteboard/*.json`, either format; plain files only). */
  function viewBoardFiles(cell: string): ViewBoard[] {
    const view = join(root(), cell, WHITEBOARD_VIEW_DIR);
    const vst = lstatOrUndefined(view);
    if (!vst || !viewSafe(cell)) return [];
    const out: ViewBoard[] = [];
    const ids = new Set<string>();
    for (const file of readdirSync(view).sort()) {
      if (!file.endsWith(".json") || file.startsWith(".")) continue;
      const st = lstatOrUndefined(join(view, file));
      if (!st?.isFile() || st.size > 8 * 1024 * 1024) continue;
      try {
        const b = cellWhiteboardOf(JSON.parse(readFileSync(join(view, file), "utf8")));
        if (b && !ids.has(b.board.id)) {
          ids.add(b.board.id);
          out.push({ cell, file, board: b.board, ...(b.provenance ? { provenance: b.provenance } : {}) });
        }
      } catch {
        // not a board: kb check says which
      }
    }
    return out;
  }
  /** The cells that may hold boards: `projects/<p>/<cell>` and `libraries/<lib>/<cell>` with a whiteboard view. */
  function cellsWithBoards(): string[] {
    const out: string[] = [];
    for (const top of [PROJECTS_DIR, "libraries"]) {
      let groups: string[] = [];
      try {
        groups = readdirSync(join(root(), top));
      } catch {
        continue;
      }
      for (const g of groups) {
        if (g.startsWith(".")) continue;
        let cells: string[] = [];
        try {
          cells = readdirSync(join(root(), top, g));
        } catch {
          continue;
        }
        for (const c of cells) if (!c.startsWith(".") && lstatOrUndefined(join(root(), top, g, c, WHITEBOARD_VIEW_DIR))?.isDirectory()) out.push(`${top}/${g}/${c}`);
      }
    }
    return out;
  }
  /**
   * A board by id. Copied cells share board ids (D0468), so (batch 35 fix W 1) with the cell (`item`) given only that
   * cell is searched; with none every cell is, and an id two cells hold is refused rather than guessed.
   */
  async function findBoard(id: string, item?: string): Promise<ViewBoard | undefined> {
    if (item) {
      const cell = await itemFolder(item);
      if (!isCellFolder(cell)) return undefined;
      return viewBoardFiles(cell).find((x) => x.board.id === id);
    }
    const hits: ViewBoard[] = [];
    for (const cell of cellsWithBoards()) {
      const b = viewBoardFiles(cell).find((x) => x.board.id === id);
      if (b) hits.push(b);
    }
    if (hits.length > 1) throw new Error(`Whiteboard "${id}" is in more than one cell (${hits.map((b) => b.cell).join(", ")}): say which cell (item)`);
    return hits[0];
  }
  const isCellFolder = (cell: string) => /^(projects|libraries)\/[^/]+\/[^/]+$/.test(cell) && !cell.split("/").some((x) => x.startsWith("."));
  const asViewBoard = (b: ViewBoard["board"]): KbWhiteboard => ({ id: b.id, name: b.name, strokes: Stroke.array().parse(b.strokes), shapes: SketchShape.array().parse(b.shapes), ...(typeof b.mmPerUnit === "number" && b.mmPerUnit > 0 ? { mmPerUnit: b.mmPerUnit } : {}) });

  const h: KbInkHandlers = {
    async "kb.ink.get"({ space }) {
      return { ink: (await inkFile(space))?.file.marks ?? [] };
    },

    async "kb.ink.put"({ space, ink, replaces }, actor) {
      if (!space) throw new Error("kb.ink.put needs the space key");
      const strokes = Stroke.array().min(1).parse(ink?.strokes);
      // A space Zhinü knows must be filed under its own key (a typo would hide the ink); a 3D view's key names its item and camera (D0227: `viewInkKey`); spaces Zhinü doesn't know are filed as given.
      const known = InkSpace.safeParse(ink.space);
      if (known.success && inkSpaceKey(known.data) !== space) throw new Error(`The space key "${space}" isn't this space's ("${inkSpaceKey(known.data)}")`);
      const author = authorOf(actor);
      // A 3D view's strokes in the model (Niulang D0220): only for strokes of this mark, and only on a view space.
      if (ink.world?.length && ink.space.type !== "view") throw new Error("Only ink on a 3D view has a place in the model (world)");
      const ids = new Set(strokes.map((s) => s.id));
      let world = ink.world === undefined ? undefined : InkWorld.array().parse(ink.world).filter((w) => ids.has(w.stroke));
      const item = typeof ink.space.item === "string" ? ink.space.item : undefined;
      if (item) await itemIsThere(item);
      const cur = await inkFile(space); // nothing waits between this and the write
      // `replaces` (Niulang D0220, "Keep it flat"): the mark is rewritten in place and keeps who drew it and when;
      // as with kb.ink.remove, people may rewrite any ink, an agent only its own.
      const named = replaces === undefined ? undefined : cur?.file.marks.find((m) => m.id === replaces);
      if (replaces !== undefined && !named) throw new Error(`No ink ${replaces} in ${space}`);
      // A person's strokes sent again (the answer to the first was lost, Qixi Q0107) are the mark there is, known by who
      // drew it and the strokes' ids: kept once, and as they are now if they were changed meanwhile (kept flat, followed
      // their face). Not an agent's: it may well call each of its drawings "s1".
      const strokeIds = (l: readonly Stroke[]) => JSON.stringify(l.map((s) => s.id));
      const old = named ?? (actor.kind === "human" ? cur?.file.marks.find((m) => m.origin === "human" && m.by === byOf(actor) && strokeIds(m.strokes) === strokeIds(strokes)) : undefined);
      if (old && actor.kind !== "human" && !(old.origin === "ai" && old.by === actor.model)) throw new Error("An agent can only rewrite its own ink; ask the person to change theirs");
      const plain = (l: readonly Stroke[], w: readonly InkWorld[] | undefined) => JSON.stringify([l.map(({ by: _, ...s }) => s), (w ?? []).map(({ through: _, ...x }) => x)]);
      if (old && !named && plain(old.strokes, old.world) === plain(strokes, world)) return { id: old.id };
      const oldBy = new Map(old?.strokes.map((s) => [s.id, s.by]) ?? []);
      // Show through is kb.ink.through's (Niulang 0222): a rewrite (the 3D view writing followed ink back from its
      // copy) keeps each stroke's flag as the file has it now, so one set meanwhile (an agent's) isn't dropped.
      if (old && world) {
        const was = new Map((old.world ?? []).map((w) => [w.stroke, w.through]));
        world = world.map((w) => {
          const { through: _, ...rest } = w;
          const t = was.get(w.stroke);
          return t ? { ...rest, through: t } : rest;
        });
      }
      const mark: KbInk = old ? {
        id: old.id,
        space: ink.space,
        strokes: strokes.map((s) => ({ ...s, by: oldBy.get(s.id) ?? author })),
        by: old.by,
        at: old.at,
        origin: old.origin,
        ...(world?.length ? { world } : {}),
      } : {
        id: randomUUID(),
        space: ink.space,
        // Who drew it comes from the connection, never from the client (D0016).
        strokes: strokes.map((s) => ({ ...s, by: author })),
        by: byOf(actor),
        at: new Date().toISOString(),
        origin: actor.kind === "human" ? "human" : "ai",
        ...(world?.length ? { world } : {}),
      };
      const title = typeof ink.space.title === "string" ? ink.space.title : typeof ink.space.name === "string" ? ink.space.name : undefined;
      const path = cur?.path ?? inkPath(space);
      const node: KbInkFile = {
        schemaVersion: KB_INK_SCHEMA_VERSION, id: inkNodeId(space), kind: "ink", space,
        ...(cur?.file.title ?? title ? { title: cur?.file.title ?? title } : {}),
        ...(cur?.file.item ?? item ? { item: cur?.file.item ?? item } : {}),
        marks: old ? cur!.file.marks.map((m) => (m.id === old.id ? mark : m)) : [...(cur?.file.marks ?? []), mark],
      };
      await write(path, node as unknown as Record<string, unknown>, actor, cur?.text);
      return { id: mark.id };
    },

    async "kb.ink.remove"({ space, ids }, actor) {
      const cur = await inkFile(space);
      if (!cur) return { removed: 0 };
      const want = new Set(ids);
      // People remove any ink; an agent only its own (as clear_my_overlays, D0170).
      const mayRemove = (m: KbInk) => want.has(m.id) && (actor.kind === "human" || (m.origin === "ai" && m.by === actor.model));
      const keep = cur.file.marks.filter((m) => !mayRemove(m));
      const removed = cur.file.marks.length - keep.length;
      if (!removed) {
        if (actor.kind === "agent" && cur.file.marks.some((m) => want.has(m.id))) throw new Error("An agent can only remove its own ink; ask the person to remove theirs");
        return { removed: 0 };
      }
      await write(cur.path, { ...cur.file, marks: keep } as unknown as Record<string, unknown>, actor, cur.text);
      return { removed };
    },

    async "kb.ink.through"({ space, marks, strokes, on }, actor) {
      // Show through (Niulang 0222): how ink is drawn, not what was drawn, so anyone may set it on anyone's 3D view
      // ink; who and when are kept with the stroke (D0016). Only strokes read into the model: one with no reading is
      // drawn flat at its own camera, where showing through changes nothing (no reading is made up to carry it).
      const cur = await inkFile(space);
      if (!cur) throw new Error(`No ink in ${space}`);
      const want = new Set(marks);
      const only = strokes?.length ? new Set(strokes) : undefined;
      if (!cur.file.marks.some((m) => want.has(m.id))) throw new Error(`None of ${marks.join(", ")} is ink in ${space}`);
      const through = { by: byOf(actor), at: new Date().toISOString(), origin: actor.kind === "human" ? "human" as const : "ai" as const };
      let changed = 0, read = 0;
      const next = cur.file.marks.map((m) => {
        if (!want.has(m.id)) return m;
        if (m.space.type !== "view") throw new Error("Show through is for ink on a 3D view");
        const world = m.strokes.filter((st) => !only || only.has(st.id)).reduce((list, st) => {
          const i = list.findIndex((w) => w.stroke === st.id);
          if (i < 0 || list[i]!.kind === "flat") return list;
          read++;
          const w = list[i]!;
          if (!!w.through === on) return list;
          changed++;
          const { through: _, ...rest } = w;
          const nw = on ? { ...rest, through } : rest;
          return list.map((x, k) => (k === i ? nw : x));
        }, m.world ?? []);
        return world.length ? { ...m, world } : m;
      });
      if (!read) throw new Error("None of these strokes has a place in the model (ink kept flat, or not read): Show through is for ink read into the 3D model");
      if (changed) await write(cur.path, { ...cur.file, marks: next } as unknown as Record<string, unknown>, actor, cur.text);
      return { changed };
    },

    async "kb.ink.list"({ item, marks }) {
      const asked = index();
      void lookElsewhere(asked).catch(() => undefined);
      const idx = await asked;
      const spaces: { space: string; title?: string; count: number; ink?: KbInk[] }[] = [];
      for (const n of Object.values(idx.nodes)) {
        if (n.kind !== "ink" || n.parent) continue;
        let f: KbInkFile;
        try {
          f = parseKbInkFile(JSON.parse(readFileSync(join(root(), n.path), "utf8")));
        } catch {
          continue; // not one of ours (or broken): kb check reports it
        }
        if (!f.marks.length || (item !== undefined && f.item !== item)) continue;
        // With `marks` (batch 41 v1): the file's ink as kb.ink.get answers it (read here already), one call for a page's ink.
        spaces.push({ space: f.space, ...(f.title ? { title: f.title } : {}), count: f.marks.length, ...(marks ? { ink: f.marks } : {}) });
      }
      return { spaces: spaces.sort((a, b) => a.space.localeCompare(b.space)) };
    },

    // Strokes across places (Qixi Q0030): one file each in chat/ink/, written only there, under a name made from a
    // checked id; a symbolic link or a folder in its place is never read or written through.
    async "kb.ink.across.list"({ spaces, item, touching }) {
      const want = spaces?.length ? new Set(spaces) : undefined;
      let list = acrossAll().filter((a) => (!want && item === undefined) || (want && acrossPlaces(a).some((k) => want.has(k))) || (item !== undefined && a.items.includes(item)));
      // `touching` (batch 35 fix A, additive): only strokes on one of these cells or through one of these places.
      if (touching) {
        const keys = new Set(touching.spaces ?? []), cells = new Set(touching.items ?? []);
        list = list.filter((a) => a.items.some((i) => cells.has(i)) || acrossPlaces(a).some((k) => keys.has(k)));
      }
      return { across: list };
    },

    async "kb.ink.across.put"({ across }, actor) {
      const id = String(across?.id ?? "");
      if (!ACROSS_ID.test(id)) throw new Error("A stroke across windows needs an id of letters, digits and dashes");
      const at0 = acrossAt(id);
      if (at0.kind === "other") throw new Error(`${CHAT_INK_DIR}/${acrossFileName(id)} isn't a plain file`);
      // A file there that doesn't parse (broken, too big, a newer version): only a person may write over it (fix A).
      if (at0.kind === "file" && !at0.a && actor.kind !== "human") throw new Error("There is a file for this ink that this version can't read; an agent can't write over it");
      const old = at0.kind === "file" ? at0.a : undefined;
      if (old && actor.kind !== "human" && !isAuthor(old, actor)) throw new Error("An agent can only rewrite its own ink; ask the person to change theirs");
      const author = authorOf(actor);
      const key = `${root()}\u0000${id}`;
      const { editedBy: _eb, editedAt: _ea, ...sent } = across as typeof across & { editedBy?: unknown; editedAt?: unknown };
      // Who drew it comes from the connection (D0016): a stroke kept again (redo, a colour change) keeps who drew it and when.
      let parsed = InkAcross.parse({
        ...sent,
        id,
        by: old?.by ?? byOf(actor),
        at: old?.at ?? new Date().toISOString(),
        origin: old?.origin ?? (actor.kind === "human" ? "human" : "ai"),
      });
      let by = old?.stroke?.by ?? old?.anchors[0]?.piece.by ?? author;
      let edited: Pick<InkAcross, "editedBy" | "editedAt"> = old ? { ...(old.editedBy ? { editedBy: old.editedBy } : {}), ...(old.editedAt ? { editedAt: old.editedAt } : {}) } : {};
      if (old && !isAuthor(old, actor) && acrossContent(old, { looks: false }) !== acrossContent(parsed, { looks: false })) {
        // Someone else changed its shape, words or places: still drawn by its author, changed by them (fix A).
        edited = { editedBy: byOf(actor), editedAt: new Date().toISOString() };
      }
      // Undo after erasing: the same stroke put back is still who drew it, then (fix A). Only by a person, or the agent that drew it.
      const was = old ? undefined : erased.get(key);
      if (was && was.content === acrossContent(parsed) && (actor.kind === "human" || (was.origin === "ai" && was.by === byOf(actor)))) {
        parsed = { ...parsed, by: was.by, at: was.at, origin: was.origin };
        if (was.author) by = was.author;
        edited = { ...(was.editedBy ? { editedBy: was.editedBy } : {}), ...(was.editedAt ? { editedAt: was.editedAt } : {}) };
      }
      const a: InkAcross = {
        ...parsed,
        ...edited,
        ...(parsed.stroke ? { stroke: { ...parsed.stroke, by } } : {}),
        anchors: parsed.anchors.map((x) => ({ ...x, piece: { ...x.piece, by } })),
      };
      const text = inkAcrossText(a);
      if (Buffer.byteLength(text) > ACROSS_MAX_BYTES) throw new Error(`A stroke across windows is kept in at most ${ACROSS_MAX_BYTES / 1024 / 1024} MB; this one is bigger`);
      const dir = acrossDir(true)!;
      const path = join(dir, acrossFileName(id));
      if (existsSync(path) && !lstatSync(path).isFile()) throw new Error(`${CHAT_INK_DIR}/${acrossFileName(id)} isn't a plain file`);
      // Crash-safe: a whole new file (a fresh name, never through anything already there), then renamed over the old one.
      const tmp = join(dir, `.${acrossFileName(id)}.${randomUUID()}.tmp`);
      try {
        writeFileSync(tmp, text, { flag: "wx" });
        renameSync(tmp, path);
      } catch (e) {
        try {
          unlinkSync(tmp);
        } catch {
          /* not made */
        }
        throw e;
      }
      erased.delete(key);
      return { id };
    },

    async "kb.ink.across.remove"({ ids }, actor) {
      let removed = 0;
      for (const id of new Set(ids ?? [])) {
        if (!ACROSS_ID.test(id)) continue;
        const at = acrossAt(id);
        if (at.kind !== "file") continue;
        const a = at.a;
        // A file that doesn't parse (broken, too big, a newer version, another id) can be erased, but only by a person (fix A).
        if (!a && actor.kind !== "human") throw new Error("This ink's file can't be read; only the person can remove it");
        // People remove any ink; an agent only its own (as kb.ink.remove, D0170).
        if (a && actor.kind !== "human" && !isAuthor(a, actor)) throw new Error("An agent can only remove its own ink; ask the person to remove theirs");
        unlinkSync(join(acrossDir()!, acrossFileName(id)));
        if (a) {
          const author = a.stroke?.by ?? a.anchors[0]?.piece.by;
          remember(`${root()}\u0000${id}`, { by: a.by, at: a.at, origin: a.origin, ...(a.editedBy ? { editedBy: a.editedBy } : {}), ...(a.editedAt ? { editedAt: a.editedAt } : {}), ...(author ? { author } : {}), content: acrossContent(a) });
        }
        removed++;
      }
      return { removed };
    },

    // Whiteboards are a view of a cell (Qixi Q0031, kbSchemaVersion 17): `<cell>/views/whiteboard/<name>.json`, each
    // board a page, the one board format (`qixi-whiteboard` v2) Zhinü's design boards use too. No knowledge base boards:
    // with no item, the list is empty and a new board is refused.
    async "kb.whiteboard.list"({ item }) {
      if (!item) return { whiteboards: [] };
      const cell = await itemFolder(item);
      if (!/^(projects|libraries)\/[^/]+\/[^/]+$/.test(cell)) return { whiteboards: [] };
      const out = viewBoardFiles(cell).map(({ board }) => ({ id: board.id, name: board.name, item }));
      return { whiteboards: out.sort((a, b) => a.name.localeCompare(b.name)) };
    },

    async "kb.whiteboard.get"({ id, item }) {
      const w = await findBoard(id, item);
      if (!w) throw new Error(`No whiteboard "${id}" in the knowledge base`);
      return { whiteboard: asViewBoard(w.board) };
    },

    async "kb.whiteboard.put"({ whiteboard, item }, actor) {
      const id = whiteboard?.id || `wb-${randomUUID().slice(0, 8)}`;
      if (!/^[A-Za-z0-9][A-Za-z0-9_.:-]{0,127}$/.test(id)) throw new Error("A whiteboard's id is letters, digits and - _ . : only");
      const name = (whiteboard?.name ?? "").trim();
      if (!name) throw new Error("A whiteboard needs a name");
      // The caller's cell (`item`) is the board's: only that cell's board of this id is replaced (copied cells share ids,
      // D0468; batch 35 fix W 1). With no item, a board that exists stays in its cell (refused if two cells hold the id).
      const cell = item ? await itemFolder(item) : (await findBoard(id))?.cell;
      if (cell === undefined || cell === "") throw new Error("A whiteboard is a view of a cell (Qixi Q0031): say which cell (item); there are no knowledge base whiteboards");
      if (!isCellFolder(cell)) throw new Error(`"${item}" isn't a cell (a whiteboard is a view of a cell)`);
      const cur = viewBoardFiles(cell).find((x) => x.board.id === id);
      const strokes = Stroke.array().parse(whiteboard.strokes ?? []);
      const shapes = SketchShape.array().parse(whiteboard.shapes ?? []);
      // Authorship (D0016, D0128): kept strokes and shapes keep who drew them; new ones are the caller's.
      const author = authorOf(actor);
      const oldStroke = new Map(((cur?.board.strokes ?? []) as { id: string; by?: StrokeAuthor }[]).map((s) => [s.id, s.by]));
      const oldShape = new Map(((cur?.board.shapes ?? []) as { id: string; by?: StrokeAuthor }[]).map((s) => [s.id, s.by]));
      const stamp = <T extends { id: string; by?: StrokeAuthor }>(x: T, old: Map<string, StrokeAuthor | undefined>): T => {
        const by = old.has(x.id) ? old.get(x.id) : author;
        const { by: _sent, ...rest } = x;
        return (by ? { ...rest, by } : rest) as T;
      };
      const view = join(root(), cell, WHITEBOARD_VIEW_DIR);
      if (!viewSafe(cell)) throw new Error(`${cell}/${WHITEBOARD_VIEW_DIR} (or ${cell}/views) is a symbolic link or not a folder: no whiteboard is written there`);
      // The name is the file name: a name another board of this cell has is refused; the board keeps its own file.
      const base = fileName(name);
      const others = viewBoardFiles(cell).filter((b) => b.board.id !== id);
      const taken = others.find((b) => fileName(b.board.name) === base);
      if (taken) throw new Error(`There is already a whiteboard called "${taken.board.name}" here`);
      let file = cur && fileName(cur.board.name) === base ? cur.file : undefined;
      for (let k = 1; !file; k++) {
        const n = `${k === 1 ? base : `${base} (${k})`}.json`;
        if (!lstatOrUndefined(join(view, n))) file = n;
      }
      // What Zhinü keeps on a board that this API doesn't carry (`board`, `sheet`) stays as it was.
      const extras: Record<string, unknown> = {};
      for (const [k, v] of Object.entries(cur?.board ?? {})) if (!["id", "name", "strokes", "shapes", "mmPerUnit"].includes(k)) extras[k] = v;
      const board = {
        ...extras, id, name,
        strokes: strokes.map((s) => stamp(s, oldStroke)),
        shapes: shapes.map((s) => stamp(s, oldShape)),
        ...(whiteboard.mmPerUnit ? { mmPerUnit: whiteboard.mmPerUnit } : {}),
      };
      const provenance = cur?.provenance ?? { origin: actor.kind === "human" ? "human" : "ai", by: byOf(actor), ...(actor.kind !== "human" ? { model: actor.model } : {}), date: new Date().toISOString(), verification: { level: "unverified" } };
      mkdirSync(view, { recursive: true });
      const path = join(view, file);
      const pst = lstatOrUndefined(path);
      if (pst && !pst.isFile()) throw new Error(`${cell}/${WHITEBOARD_VIEW_DIR}/${file} isn't a plain file`);
      // Crash-safe: a whole new file, then renamed over the old one; a new name: the old file goes after.
      const tmp = join(view, `.${file}.${process.pid}.tmp`);
      writeFileSync(tmp, `${JSON.stringify(cellWhiteboardFile(board, provenance), null, 2)}\n`);
      renameSync(tmp, path);
      if (cur && cur.file !== file) unlinkSync(join(root(), cur.cell, WHITEBOARD_VIEW_DIR, cur.file));
      return { id };
    },

    async "kb.whiteboard.rename"({ id, name, item }, actor) {
      const w = await findBoard(id, item);
      if (!w) throw new Error(`No whiteboard "${id}" in the knowledge base`);
      return h["kb.whiteboard.put"]({ whiteboard: { ...asViewBoard(w.board), name }, ...(item ? { item } : {}) }, actor);
    },

    async "kb.whiteboard.remove"({ id, item }, actor) {
      const w = await findBoard(id, item);
      if (!w) return { removed: false };
      if (!viewSafe(w.cell)) throw new Error(`${w.cell}/${WHITEBOARD_VIEW_DIR} (or ${w.cell}/views) is a symbolic link or not a folder: nothing is removed there`);
      // To the Qixi trash, restorable (batch 36 f2; was deleted): opening the cell in Zhinü then drops the board's
      // `prov` line from its schematic.jsonl (cell-whiteboards.ts `dropTrashedBoardProv`).
      moveToTrash(root(), [`${w.cell}/${WHITEBOARD_VIEW_DIR}/${w.file}`], { who: whoOf(actor), at: new Date().toISOString(), why: `whiteboard "${w.board.name}" removed` });
      // An empty view folder is no view (Q0029): the last board removed takes the folder with it, only when truly
      // empty (fix W 4: a dot file there may be the other app's board being written).
      try {
        const view = join(root(), w.cell, WHITEBOARD_VIEW_DIR);
        if (readdirSync(view).length === 0) rmdirSync(view);
      } catch {
        /* none */
      }
      return { removed: true };
    },
  };
  const { "kb.ink.put": put, "kb.ink.remove": remove, "kb.ink.through": through } = h;
  h["kb.ink.put"] = (p, actor) => inTurn(p.space, () => untilFresh(() => put(p, actor)));
  h["kb.ink.remove"] = (p, actor) => inTurn(p.space, () => untilFresh(() => remove(p, actor)));
  h["kb.ink.through"] = (p, actor) => inTurn(p.space, () => untilFresh(() => through(p, actor)));
  return h;
}
