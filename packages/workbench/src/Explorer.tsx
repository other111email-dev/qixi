/**
 * VS Code–style file tree for "under the hood" files of the open design, and
 * folders opened in it (D0072). Sheet files open as their schematic by
 * default, or as JSON; right-click a file to choose, or to change the
 * default. The roots are the person's list (D0139): drag a root to reorder,
 * right-click it to rename or remove, right-click the empty space to add a
 * folder. The open design is revealed in its root's tree (the product root,
 * D0156, else the workspace's); open folders have indent guides.
 *
 * A cell (a folder ending in .cell, Qixi Q0577, Q0578) is one row with its own icon: a click on its name opens the cell,
 * its arrow shows its files as on any folder. Cells start closed; one the person opened stays open, here and after a reload.
 */
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { cellDirOfPath, cellNameOf, CELL_EXT, hasCellExt } from "@zhinu/core";
import { kbIdHere, projectMenu, useKbs } from "./kbs/kbs.ts";

export interface FileEntry {
  /** Unique id, e.g. "kicad/ecc83-pp.kicad_sch". */
  id: string;
  group: string;
  /** Path shown in the tree, relative to its group (may contain folders). */
  path: string;
  lang: "json" | "sexpr" | "text";
  size?: number;
  /** An add-on's data (D0127): kept while the add-on is off, and shown as belonging to it. */
  addon?: { id: string; name: string; on: boolean };
  /** A sheet file: the sheet (instance path) it opens as when shown as a schematic (D0072). */
  sheet?: string;
  /** When the sheet is used more than once: every copy, by hierarchy path and name. */
  copies?: { path: string; name: string }[];
  /** A whiteboard file of the open design (whiteboards/<name>.json, D0142): the whiteboard's id; it opens as the whiteboard (D0185). */
  whiteboard?: string;
  /** In a folder opened in the explorer: that folder (D0072). */
  folder?: string;
  /** A file the Plot window can plot, as the server judged it (D0497), and its modified time (ms) for newest first. */
  plot?: true;
  mtime?: number;
}

export type OpenAs = "default" | "whiteboard" | "schematic" | "schematic-tab" | "schematic-window" | "raw" | "board" | "pdf" | "table" | "plot" | { copy: string };

/**
 * The knowledge base root, worded the same in Zhinü and Niulang (D0448): its name, and the tooltip that
 * says what it is. The line under a root is one short line (its path); the details go in the tooltip.
 */
export const KB_ROOT_NAME = "Knowledge base";
export const kbRootDetail = (dir: string, more = ""): string =>
  `${dir}: the knowledge base, the folder with every project's cells and knowledge (D0108, D0364)${more}`;

export interface MenuItem {
  label: string;
  run(): void;
  checked?: boolean;
  disabled?: boolean;
}

interface Props {
  files: FileEntry[];
  /** The roots (D0139), in order; `key` is what FileEntry.group names (else `name`). */
  groups: { key?: string; name: string; hint: string; detail?: string; onReveal?: () => void; action?: { label: string; title: string; run(): void }; collapsed?: boolean; folderTitles?: Record<string, string>; folder?: string }[];
  active?: string;
  /** A root's own menu (rename, move, remove; D0139). */
  rootMenu?: (key: string) => MenuItem[];
  /** Drag a root onto another to put it there (D0139). */
  onReorder?: (key: string, beforeKey: string) => void;
  /** Items of the menu on empty space (add roots, settings; D0139). */
  blankMenu?: MenuItem[];
  /**
   * A folder to reveal (expanded, scrolled to and marked, like VS Code's reveal active file): the open
   * design (D0139). `group` is a root's key ("product", "workspace", …; D0156), `path` inside it. A
   * collapsed root opens to show it.
   */
  reveal?: { group: string; path: string };
  /** A file to reveal and mark ("Show in explorer", D0158): its folders open and it is scrolled to; `n` asks again. */
  revealFile?: { id: string; n: number };
  onOpen(file: FileEntry, as: OpenAs): void;
  /** A click on a cell's name: open it. `dir`: its folder from the knowledge base's top, `projects/blink.cell`. */
  onOpenCell?: (dir: string) => void;
  /** Subfolders of a folder, for the folder picker (live only). */
  browse?: (dir?: string) => Promise<{ dir: string; parent?: string; dirs: string[] }>;
  openFolder?: (dir: string) => Promise<void>;
  /** Does the file hold plot data? Checked when its menu opens, so "Open as a plot" isn't offered for settings files. */
  canPlot?: (file: FileEntry) => Promise<boolean>;
  /** Extra marks and menu items for a file (simulation files, D0124: circuit.cir is generated, runs can be out of date or removed). */
  decorate?: (file: FileEntry) => FileDecoration | undefined;
  /**
   * Delete a file or a folder (Zhinü D0327): offered on their right-click menus and on the Delete key. The app
   * shows what links to it first and moves it to the trash. A folder comes with the files listed under it.
   */
  onDelete?: (target: DeleteTarget) => void;
  /**
   * Whether a target may be deleted at all (batch 31 f10, Q0017): the knowledge base's top folders and AGENTS.md /
   * README.md get no Delete in their menus and Del does nothing on them. Default: everything onDelete takes.
   */
  canDelete?: (target: DeleteTarget) => boolean;
  /**
   * Roots whose folders start folded, except the way to the open cell (D0139, D0156; default "workspace" and
   * "product"). Zhinü adds "kb" (batch 26 d8, D0471: its root key since D0467); Niulang's knowledge base root keeps
   * its folders open, as it always has.
   */
  foldedRoots?: string[];
}

export type DeleteTarget = { file: FileEntry } | { folder: { group: string; path: string; files: FileEntry[] } };

export interface FileDecoration {
  badge?: string;
  title?: string;
  menu?: { label: string; run(): void }[];
}

interface Node {
  name: string;
  file?: FileEntry;
  children: Map<string, Node>;
}

/** A cell's icon in a tree (Qixi Q0577; Ben, 2027-01-01: the DNA). */
export const CELL_ICON = "🧬";
/** The part of a tree key (`<root>/<path>`) up to a cell's own folder; undefined: not in one. */
const cellKey = (key: string): string | undefined => /^[^/]+\/(?:.*?[^/])\.cell(?=\/|$)/.exec(key)?.[0];
/** A path to reveal stops at the cell: the row is the cell, its files show by its arrow. */
const toCell = (path: string): string => /^(?:.*?[^/])\.cell(?=\/|$)/.exec(path)?.[0] ?? path;
/** The cell a row is, from a file in it: its folder from the knowledge base's top, whichever root it is listed under. */
const cellDirOfFile = (f: FileEntry | undefined): string | undefined => cellDirOfPath(/^disk:workspace:(.+)$/.exec(f?.id ?? "")?.[1] ?? f?.path ?? "");
/** The cells whose files are shown, kept per browser and knowledge base, the last 200. */
const OPEN_CELLS_KEY = () => `qixi-files-cells:${kbIdHere() ?? ""}`;
function openCells(): string[] {
  try {
    const l: unknown = JSON.parse(localStorage.getItem(OPEN_CELLS_KEY()) ?? "[]");
    return Array.isArray(l) ? l.filter((x): x is string => typeof x === "string") : [];
  } catch {
    return [];
  }
}
function keepOpenCells(keys: string[]) {
  try {
    localStorage.setItem(OPEN_CELLS_KEY(), JSON.stringify(keys.slice(-200)));
  } catch {
    /* not remembered */
  }
}

function tree(files: FileEntry[]): Node {
  const root: Node = { name: "", children: new Map() };
  for (const f of files) {
    let cur = root;
    const parts = f.path.split("/");
    parts.forEach((part, i) => {
      let next = cur.children.get(part);
      if (!next) {
        next = { name: part, children: new Map() };
        cur.children.set(part, next);
      }
      if (i === parts.length - 1) next.file = f;
      cur = next;
    });
  }
  return root;
}

const fmtSize = (n?: number) => (n === undefined ? "" : n > 1e6 ? `${(n / 1e6).toFixed(1)} MB` : n > 1e3 ? `${Math.round(n / 1e3)} kB` : `${n} B`);

/** How sheet files open on click (per browser): as the schematic (default) or as JSON. */
export type SheetDefault = "schematic" | "raw";
const SHEET_DEFAULT_KEY = "zhinu-sheet-open";
export function sheetDefault(): SheetDefault {
  try {
    return localStorage.getItem(SHEET_DEFAULT_KEY) === "raw" ? "raw" : "schematic";
  } catch {
    return "schematic";
  }
}
function setSheetDefault(v: SheetDefault) {
  try {
    localStorage.setItem(SHEET_DEFAULT_KEY, v);
  } catch {
    /* not remembered */
  }
}

/** Where a sheet opens (D0080): as a tab in the schematic window in front (default), or in its own tiled window. */
export type SheetPlace = "tab" | "window";
const SHEET_PLACE_KEY = "zhinu-sheet-place";
export function sheetPlace(): SheetPlace {
  try {
    return localStorage.getItem(SHEET_PLACE_KEY) === "window" ? "window" : "tab";
  } catch {
    return "tab";
  }
}
function setSheetPlace(v: SheetPlace) {
  try {
    localStorage.setItem(SHEET_PLACE_KEY, v);
  } catch {
    /* not remembered */
  }
}

export const isBoardFile = (path: string) => /\.kicad_pcb$/i.test(path);

type Menu = { x: number; y: number; file?: FileEntry; root?: string; folder?: { group: string; path: string; files: FileEntry[] }; node?: Node };

/** Every file under a tree node. */
const filesUnder = (n: Node): FileEntry[] => [...(n.file ? [n.file] : []), ...[...n.children.values()].flatMap(filesUnder)];

/** Expand all stops before the tree would show more rows than this (batch 31 f11). */
export const EXPAND_ALL_MAX_ROWS = 500;

/**
 * A folder's chain of single-child folders (batch 31 f7, Ben: "detect if only one child folder it will automatically
 * descend in, like what vscode does"): the names on the way, the last node and its key. Files opens the whole chain
 * with one click (each folder keeps its own row, so the knowledge base's folders keep their names and menus); the
 * Open… dialog shows the chain as one row.
 */
function compact(node: Node, key: string): { names: string[]; node: Node; key: string } {
  const names = [node.name];
  let n = node;
  let k = key;
  while (!n.file && n.children.size === 1) {
    const only = [...n.children.values()][0]!;
    if (only.file || hasCellExt(only.name)) break;
    names.push(only.name);
    n = only;
    k = `${k}/${only.name}`;
  }
  return { names, node: n, key: k };
}

/** Every folder key below a node (itself included). */
function folderKeys(node: Node, key: string, out: string[] = []): string[] {
  if (node.file) return out;
  out.push(key);
  for (const c of node.children.values()) folderKeys(c, `${key}/${c.name}`, out);
  return out;
}

export function Explorer({ files, groups, active, onOpen, onOpenCell, browse, openFolder, canPlot, decorate, rootMenu, onReorder, blankMenu, reveal, revealFile, onDelete, canDelete, foldedRoots = ["workspace", "product"] }: Props) {
  /** Folders the person closed, and (in the workspace root, collapsed by default) those they opened (D0139). */
  const [closed, setClosed] = useState<Set<string>>(new Set());
  const [opened, setOpened] = useState<Set<string>>(() => new Set(openCells()));
  useEffect(() => keepOpenCells([...opened].filter((k) => cellKey(k))), [opened]);
  const [dragRoot, setDragRoot] = useState<string>();
  const revealKey = reveal ? `${reveal.group}/${toCell(reveal.path)}` : undefined;
  // Revealing the open design (on open and on switching designs): its folders open, scrolled into view.
  useEffect(() => {
    if (!reveal || !revealKey) return;
    const parts = toCell(reveal.path).split("/");
    // The way to the cell; the cell itself stays as the person left it.
    const keys = parts.map((_, i) => `${reveal.group}/${parts.slice(0, i + 1).join("/")}`).filter((k) => !cellKey(k));
    setOpened((s) => new Set([...s, reveal.group, ...keys]));
    setClosed((s) => new Set([...s].filter((k) => k !== reveal.group && !keys.includes(k))));
    const t = setTimeout(() => nav.current?.querySelector(".tree-dir.tree-revealed")?.scrollIntoView({ block: "start", behavior: "smooth" }), 50);
    return () => clearTimeout(t);
  }, [revealKey]);
  // Revealing a file (D0158): the folders on its way open, its root too, and it is scrolled to and marked.
  const fileToReveal = revealFile ? files.find((f) => f.id === revealFile.id) : undefined;
  const fileRevealKey = fileToReveal && revealFile ? `${revealFile.n}|${fileToReveal.id}` : undefined;
  useEffect(() => {
    if (!fileToReveal) return;
    const parts = fileToReveal.path.split("/").slice(0, -1);
    const keys = parts.map((_, i) => `${fileToReveal.group}/${parts.slice(0, i + 1).join("/")}`);
    setOpened((s) => new Set([...s, ...keys]));
    setClosed((s) => new Set([...s].filter((k) => k !== fileToReveal.group && !keys.includes(k))));
    const t = setTimeout(() => nav.current?.querySelector(".tree-file.tree-revealed")?.scrollIntoView({ block: "center", behavior: "smooth" }), 80);
    return () => clearTimeout(t);
  }, [fileRevealKey]);
  // A root that now shows another folder (the product root after switching design, D0156) starts fresh: no folders kept open or closed from the last one.
  const rootFolders = groups.map((g) => `${g.key ?? g.name}=${g.folder ?? ""}`).join("\n");
  const lastFolders = useRef<Map<string, string>>(new Map());
  useEffect(() => {
    const changed = groups.filter((g) => { const k = g.key ?? g.name; const was = lastFolders.current.get(k); return was !== undefined && was !== (g.folder ?? ""); }).map((g) => g.key ?? g.name);
    lastFolders.current = new Map(groups.map((g) => [g.key ?? g.name, g.folder ?? ""]));
    if (!changed.length) return;
    const stale = (k: string) => changed.some((c) => k.startsWith(`${c}/`));
    setOpened((s) => new Set([...s].filter((k) => !stale(k))));
    setClosed((s) => new Set([...s].filter((k) => !stale(k))));
  }, [rootFolders]);
  /** Roots that start collapsed (the whole knowledge base under the product root, D0156). */
  const collapsedRoots = new Set(groups.filter((g) => g.collapsed).map((g) => g.key ?? g.name));
  // A root that becomes collapsed starts closed again, even if revealing the open design opened it before: the
  // knowledge base root opened when the design was revealed in it, then the project root arrived (its listing came
  // before the roots) and the knowledge base stayed open under it (batch 32 e2e fixes 2, files.spec).
  const collapsedKey = [...collapsedRoots].sort().join("\n");
  const lastCollapsed = useRef<Set<string>>(new Set());
  useEffect(() => {
    const now = new Set(collapsedKey ? collapsedKey.split("\n") : []);
    const fresh = [...now].filter((k) => !lastCollapsed.current.has(k));
    lastCollapsed.current = now;
    if (!fresh.length) return;
    const under = (k: string) => fresh.some((r) => k === r || k.startsWith(`${r}/`));
    setOpened((s) => (s.size && [...s].some(under) ? new Set([...s].filter((k) => !under(k))) : s));
  }, [collapsedKey]);
  /**
   * In the workspace and product roots, folders start collapsed except the way to the open design and
   * everything inside it (D0139, D0156); elsewhere they start open. A collapsed root and a cell start closed.
   */
  const startsOpen = (key: string) => {
    if (collapsedRoots.has(key) || cellKey(key)) return false;
    if (!foldedRoots.some((r) => key.startsWith(`${r}/`))) return true;
    if (!revealKey) return false;
    return revealKey === key || revealKey.startsWith(`${key}/`) || key.startsWith(`${revealKey}/`);
  };
  const isOpen = (key: string) => opened.has(key) || (!closed.has(key) && startsOpen(key));
  const [menu, setMenu] = useState<Menu>();
  /** The file whose menu may offer "Open as a plot" (its content was checked). */
  const [plotOk, setPlotOk] = useState<string>();
  const menuFile = menu?.file;
  const canPlotRef = useRef(canPlot);
  canPlotRef.current = canPlot;
  useEffect(() => {
    setPlotOk(undefined);
    const check = canPlotRef.current;
    if (!menuFile || !check || !/\.(csv|tsv|txt|json|dat)$/i.test(menuFile.path)) return;
    let live = true;
    check(menuFile).then((ok) => live && ok && setPlotOk(menuFile.id), () => undefined);
    return () => void (live = false);
  }, [menuFile]);
  const [def, setDef] = useState<SheetDefault>(sheetDefault);
  const [place, setPlace] = useState<SheetPlace>(sheetPlace);
  const [picking, setPicking] = useState(false);
  // Menus and dialogs go on the window's body (this panel may be in a pop-out window), so the panel can't clip them.
  const nav = useRef<HTMLElement>(null);
  const body = () => nav.current?.ownerDocument.body ?? document.body;
  const toggle = (key: string) => {
    const was = isOpen(key);
    setOpened((s) => {
      const n = new Set(s);
      if (was) n.delete(key);
      else n.add(key);
      return n;
    });
    setClosed((s) => {
      const n = new Set(s);
      if (was) n.add(key);
      else n.delete(key);
      return n;
    });
  };
  /** "Stopped at 500 rows" after Expand all (f11), under the folder it was asked on. */
  const [note, setNote] = useState<{ key: string; text: string }>();
  /** Collapse all (f11): the folder and everything below it close; opened again, it shows its direct children only. */
  const collapseAll = (node: Node, key: string) => {
    const keys = folderKeys(node, key);
    setOpened((s) => new Set([...s].filter((k) => !keys.includes(k))));
    setClosed((s) => new Set([...s, ...keys]));
    setNote(undefined);
  };
  /**
   * Expand all (f11): recursive, level by level, and it stops before the tree would show more than 500 rows below the
   * folder, and at a cell (its files are shown by its own arrow) (Ben, 2026-12-09, asked "recursive with a 500-row cap, or one level only?": "Recursive, capped").
   */
  const expandAll = (node: Node, key: string) => {
    const open: string[] = [key];
    let rows = node.children.size;
    // A folder over the cap by itself (batch 31 review): it opens, nothing below it does, and the note says so.
    let stopped = rows > EXPAND_ALL_MAX_ROWS;
    let level: { node: Node; key: string }[] = stopped ? [] : [{ node, key }];
    while (level.length && !stopped) {
      const next: { node: Node; key: string }[] = [];
      for (const { node: n, key: k } of level) {
        for (const c of n.children.values()) {
          if (c.file) continue;
          const ck = `${k}/${c.name}`;
          if (hasCellExt(c.name)) continue;
          if (rows + c.children.size > EXPAND_ALL_MAX_ROWS) {
            stopped = true;
            break;
          }
          rows += c.children.size;
          open.push(ck);
          next.push({ node: c, key: ck });
        }
        if (stopped) break;
      }
      level = next;
    }
    setOpened((s) => new Set([...s, ...open]));
    setClosed((s) => new Set([...s].filter((k) => !open.includes(k))));
    setNote(stopped ? { key, text: `Stopped at ${EXPAND_ALL_MAX_ROWS} rows: open the rest by hand.` } : undefined);
  };
  const kbs = useKbs();
  const deletable = (t: DeleteTarget) => !!onDelete && (!canDelete || canDelete(t));
  const isActive = (f: FileEntry) => f.id === active || (!!f.sheet && active === `sheet:${f.sheet}`);
  useEffect(() => {
    if (!menu) return;
    const close = () => setMenu(undefined);
    window.addEventListener("click", close);
    window.addEventListener("keydown", close);
    return () => {
      window.removeEventListener("click", close);
      window.removeEventListener("keydown", close);
    };
  }, [menu]);

  const titleOf = (key: string) => {
    const i = key.indexOf("/");
    const g = groups.find((x) => (x.key ?? x.name) === key.slice(0, i));
    return g?.folderTitles?.[key.slice(i + 1)];
  };
  const renderNode = (node: Node, key: string, depth: number) => {
    if (node.file) {
      const f = node.file;
      return (
        <button
          key={key}
          className={`tree-file${isActive(f) ? " active" : ""}${f.id === fileToReveal?.id ? " tree-revealed" : ""}`}
          data-path={key}
          style={{ paddingLeft: 12 + depth * 12 }}
          onClick={() => onOpen(f, "default")}
          onKeyDown={(e) => {
            if (deletable({ file: f }) && (e.key === "Delete" || (e.key === "Backspace" && (e.metaKey || e.ctrlKey)))) (e.preventDefault(), e.stopPropagation(), onDelete!({ file: f }));
          }}
          onContextMenu={(e) => {
            e.preventDefault();
            e.stopPropagation();
            setMenu({ x: e.clientX, y: e.clientY, file: f });
          }}
          title={f.sheet ? `${f.path}: opens as ${def === "schematic" ? "the schematic" : "JSON"} (right-click for the other)` : f.whiteboard ? `${f.path}: opens as the whiteboard (right-click: Open as text)` : (decorate?.(f)?.title ?? f.path)}
        >
          <span className="tree-name">
            {decorate?.(f)?.badge && <span className="tree-kind">{decorate(f)!.badge} · </span>}
            {f.sheet && <span className="tree-kind" aria-label="schematic sheet">sheet · </span>}
            {f.whiteboard && <span className="tree-kind" aria-label="whiteboard">whiteboard · </span>}
            {isBoardFile(f.path) && <span className="tree-kind" aria-label="board">board · </span>}
            {/\.pdf$/i.test(f.path) && <span className="tree-kind" aria-label="PDF">pdf · </span>}
            {f.addon && !f.addon.on && <span className="tree-kind tree-addon-off" title={`Data of the ${f.addon.name} add-on, which is off: kept, and used again when it is on (Features)`} aria-label={`${f.addon.name} add-on, off`}>{f.addon.id} (off) · </span>}
            {node.name}
          </span>
          <span className="tree-size">{fmtSize(f.size)}</span>
        </button>
      );
    }
    const open = isOpen(key);
    const kids = [...node.children.values()];
    const folderOf = (): DeleteTarget => {
      const i = key.indexOf("/");
      return { folder: { group: key.slice(0, i), path: key.slice(i + 1), files: filesUnder(node) } };
    };
    // Indent guides (D0139): a thin line down each open folder; stronger for the folder holding the active file.
    const holdsActive = kids.some((c) => c.file && isActive(c.file));
    const onArrow = (e: React.MouseEvent) => {
      // Alt+click (f11, as VS Code and macOS Finder): Expand all, or Collapse all on an open folder.
      if (e.altKey) return open ? collapseAll(node, key) : expandAll(node, key);
      if (open) return toggle(key);
      // Opening descends through folders that hold only one folder (f7): one click to the files.
      const chain = compact(node, key);
      const keys: string[] = [key];
      for (let i = 1, k = key; i < chain.names.length; i++) keys.push((k = `${k}/${chain.names[i]}`));
      setOpened((s) => new Set([...s, ...keys]));
      setClosed((s) => new Set([...s].filter((x) => !keys.includes(x))));
    };
    const row = {
      className: `tree-dir${key === revealKey ? " tree-revealed" : ""}`,
      style: { paddingLeft: 12 + depth * 12 },
      "data-path": key,
      onKeyDown: (e: React.KeyboardEvent) => {
        if (key.indexOf("/") > 0 && deletable(folderOf()) && (e.key === "Delete" || (e.key === "Backspace" && (e.metaKey || e.ctrlKey)))) (e.preventDefault(), e.stopPropagation(), onDelete!(folderOf()));
      },
      onContextMenu: (e: React.MouseEvent) => {
        if (key.indexOf("/") <= 0) return;
        e.preventDefault();
        e.stopPropagation();
        const t = folderOf() as { folder: NonNullable<Menu["folder"]> };
        setMenu({ x: e.clientX, y: e.clientY, folder: t.folder, node });
      },
    };
    const cell = onOpenCell && hasCellExt(node.name) ? cellDirOfFile(filesUnder(node)[0]) : undefined;
    return (
      <div key={key}>
        {cell ? (
          <div {...row} className={`${row.className} tree-cell`}>
            <button type="button" className="tree-part tree-arrow" aria-expanded={open} aria-label={`${cellNameOf(node.name)}: its files`} title={open ? "Hide its files" : "Show its files"} onClick={onArrow}>{open ? "▾" : "▸"}</button>
            <button type="button" className="tree-part tree-name" title={key === revealKey ? "The open cell" : titleOf(key) ?? `Open ${cellNameOf(node.name)}`} onClick={() => onOpenCell!(cell)}>{CELL_ICON} {cellNameOf(node.name)}<span className="muted">{CELL_EXT}</span></button>
          </div>
        ) : (
          <button {...row} onClick={onArrow} aria-expanded={open} title={key === revealKey ? "The open cell's folder" : titleOf(key)}>
            {open ? "▾" : "▸"} {node.name}
          </button>
        )}
        {note?.key === key && <div className="tree-note" role="status" style={{ paddingLeft: 24 + depth * 12 }}>{note.text}</div>}
        {open && (
          <div className={`tree-children${holdsActive ? " guide-active" : ""}`} style={{ "--guide-x": `${12 + depth * 12 + 4}px` } as React.CSSProperties}>
            {kids.sort((a, b) => Number(!!a.file) - Number(!!b.file) || a.name.localeCompare(b.name)).map((c) => renderNode(c, `${key}/${c.name}`, depth + 1))}
          </div>
        )}
      </div>
    );
  };

  // A menu opened near the bottom or right edge moves up or left so all of it is on screen.
  const keepOnScreen = (el: HTMLDivElement | null) => {
    if (!el) return;
    const win = el.ownerDocument.defaultView ?? window;
    const r = el.getBoundingClientRect();
    if (r.bottom > win.innerHeight) el.style.top = `${Math.max(4, win.innerHeight - r.height - 4)}px`;
    if (r.right > win.innerWidth) el.style.left = `${Math.max(4, win.innerWidth - r.width - 4)}px`;
  };

  const item = (label: string, run: () => void, opts: { checked?: boolean; disabled?: boolean; note?: string } = {}) => (
    <button role="menuitem" disabled={opts.disabled} onClick={run}>
      {opts.checked !== undefined && <span className="menu-check">{opts.checked ? "✓" : ""}</span>}
      {label}
      {opts.note && <small className="muted">{opts.note}</small>}
    </button>
  );

  return (
    <nav
      ref={nav}
      className="explorer"
      aria-label="Files"
      onContextMenu={(e) => {
        e.preventDefault();
        setMenu({ x: e.clientX, y: e.clientY });
      }}
    >
      <div className="explorer-title">Explorer</div>
      {groups.map((g) => {
        const key = g.key ?? g.name;
        const open = isOpen(key);
        const inGroup = files.filter((f) => f.group === key);
        return (
          <div key={key} className={`tree-group${dragRoot && dragRoot !== key ? " tree-drop" : ""}`} data-root={key}
            onDragOver={(e) => dragRoot && dragRoot !== key && e.preventDefault()}
            onDrop={(e) => {
              e.preventDefault();
              if (dragRoot && dragRoot !== key) onReorder?.(dragRoot, key);
              setDragRoot(undefined);
            }}
          >
            <div className="tree-head"
              draggable={!!onReorder}
              onDragStart={(e) => {
                setDragRoot(key);
                e.dataTransfer.effectAllowed = "move";
                e.dataTransfer.setData("text/plain", key);
              }}
              onDragEnd={() => setDragRoot(undefined)}
              onContextMenu={(e) => {
                if (!rootMenu) return;
                e.preventDefault();
                e.stopPropagation();
                setMenu({ x: e.clientX, y: e.clientY, root: key });
              }}
            >
              <button className="tree-dir tree-root" onClick={(e) => (e.altKey ? (open ? collapseAll(tree(inGroup), key) : expandAll(tree(inGroup), key)) : toggle(key))} aria-expanded={open} title={`${g.detail ?? g.hint}${onReorder ? " · drag to reorder, right-click to rename or remove" : ""}`}>
                {open ? "▾" : "▸"} {g.name}
              </button>
              {g.onReveal && <button className="tree-reveal" onClick={g.onReveal} title="Open this folder in your file manager" aria-label={`Open ${g.name} in the file manager`}>Show</button>}
            </div>
            {open && (
              <>
                <div className="tree-hint" title={g.detail ?? g.hint}>
                  {g.hint}
                  {g.action && <> <button className="mini" onClick={g.action.run} title={g.action.title}>{g.action.label}</button></>}
                </div>
                {note?.key === key && <div className="tree-note" role="status">{note.text}</div>}
                {[...tree(inGroup).children.values()].map((c) => renderNode(c, `${key}/${c.name}`, 1))}
              </>
            )}
          </div>
        );
      })}
      <div className="explorer-blank" title="Right-click for the explorer's roots: add a folder, show the open cell as its own root, share the list with the knowledge base">{openFolder && <button className="link" onClick={() => setPicking(true)}>Add a folder…</button>}</div>

      {menu && createPortal(
        <div ref={keepOnScreen} className="ctx-menu" role="menu" style={{ left: menu.x, top: menu.y }} onClick={(e) => e.stopPropagation()}>
          {menu.file ? (
            <>
              {menu.file.sheet && !menu.file.copies && item("Open as schematic", () => (setMenu(undefined), onOpen(menu.file!, "schematic")))}
              {menu.file.sheet && !menu.file.copies && item("Open in a new tab of the schematic window", () => (setMenu(undefined), onOpen(menu.file!, "schematic-tab")))}
              {menu.file.sheet && !menu.file.copies && item("Open in its own window", () => (setMenu(undefined), onOpen(menu.file!, "schematic-window")))}
              {menu.file.copies?.map((c) => <span key={c.path}>{item(`Open as schematic: ${c.name}`, () => (setMenu(undefined), onOpen(menu.file!, { copy: c.path })))}</span>)}
              {menu.file.whiteboard && item("Open as whiteboard", () => (setMenu(undefined), onOpen(menu.file!, "whiteboard")))}
              {isBoardFile(menu.file.path) && item("Open in a layout view", () => (setMenu(undefined), onOpen(menu.file!, "board")))}
              {/\.pdf$/i.test(menu.file.path) && item("Open in the PDF tab", () => (setMenu(undefined), onOpen(menu.file!, "pdf")))}
              {/\.(csv|tsv)$/i.test(menu.file.path) && item("Open as a table", () => (setMenu(undefined), onOpen(menu.file!, "table")))}
              {(plotOk === menu.file.id || /\.raw$/i.test(menu.file.path)) && item("Open as a plot", () => (setMenu(undefined), onOpen(menu.file!, "plot")))}
              {item(menu.file.sheet ? "Open as JSON" : "Open as text", () => (setMenu(undefined), onOpen(menu.file!, "raw")))}
              {decorate?.(menu.file)?.menu?.map((m) => <span key={m.label}>{item(m.label, () => (setMenu(undefined), m.run()))}</span>)}
              {!menu.file.sheet && deletable({ file: menu.file }) && (
                <>
                  <hr />
                  {item("Delete… (Del)", () => (setMenu(undefined), onDelete!({ file: menu.file! })))}
                </>
              )}
              {menu.file.sheet && (
                <>
                  <hr />
                  <div className="menu-label">Sheet files open as</div>
                  {item("Schematic", () => (setSheetDefault("schematic"), setDef("schematic"), setMenu(undefined)), { checked: def === "schematic" })}
                  {item("JSON", () => (setSheetDefault("raw"), setDef("raw"), setMenu(undefined)), { checked: def === "raw" })}
                  <div className="menu-label">Sheets open in</div>
                  {item("A tab in the schematic window", () => (setSheetPlace("tab"), setPlace("tab"), setMenu(undefined)), { checked: place === "tab" })}
                  {item("Their own window, tiled", () => (setSheetPlace("window"), setPlace("window"), setMenu(undefined)), { checked: place === "window" })}
                </>
              )}
            </>
          ) : menu.folder ? (
            <>
              <div className="menu-label">{menu.folder.path.split("/").pop()}</div>
              {onOpenCell && hasCellExt(menu.folder.path) && item("Open", () => (setMenu(undefined), onOpenCell(cellDirOfFile(menu.folder!.files[0]) ?? menu.folder!.path)))}
              {menu.node && item("Collapse all", () => (setMenu(undefined), collapseAll(menu.node!, `${menu.folder!.group}/${menu.folder!.path}`)))}
              {menu.node && item("Expand all (Alt+click ▸)", () => (setMenu(undefined), expandAll(menu.node!, `${menu.folder!.group}/${menu.folder!.path}`)))}
              {projectMenu(kbs, kbIdHere(), menu.folder).map((m) => <span key={m.label}>{item(m.label, () => (setMenu(undefined), m.run()), { note: m.note })}</span>)}
              {deletable({ folder: menu.folder }) && (
                <>
                  <hr />
                  {item(hasCellExt(menu.folder.path) ? "Delete… (Del)" : "Delete folder… (Del)", () => (setMenu(undefined), onDelete!({ folder: menu.folder! })))}
                </>
              )}
            </>
          ) : menu.root && rootMenu ? (
            rootMenu(menu.root).map((m) => <span key={m.label}>{item(m.label, () => (setMenu(undefined), m.run()), { ...(m.checked !== undefined ? { checked: m.checked } : {}), ...(m.disabled ? { disabled: true } : {}) })}</span>)
          ) : (
            <>
              {item("Add a folder…", () => (setMenu(undefined), setPicking(true)), { disabled: !openFolder })}
              {blankMenu?.map((m) => <span key={m.label}>{item(m.label, () => (setMenu(undefined), m.run()), { ...(m.checked !== undefined ? { checked: m.checked } : {}), ...(m.disabled ? { disabled: true } : {}) })}</span>)}
            </>
          )}
        </div>,
        body(),
      )}
      {picking && browse && openFolder && createPortal(<FolderPicker browse={browse} open={openFolder} onClose={() => setPicking(false)} />, body())}
    </nav>
  );
}

/** Choose a folder on this machine (listed by the server): type a path or walk the folders. */
function FolderPicker({ browse, open, onClose }: { browse: NonNullable<Props["browse"]>; open: (dir: string) => Promise<void>; onClose(): void }) {
  const [at, setAt] = useState<{ dir: string; parent?: string; dirs: string[] }>();
  const [path, setPath] = useState("");
  const [error, setError] = useState<string>();
  // Typing wins over a listing that arrives later.
  const edited = useRef(false);
  // A folder filled in while the box has the focus is selected, so what is typed next replaces it instead of joining it.
  const box = useRef<HTMLInputElement>(null);
  useLayoutEffect(() => {
    if (!edited.current && document.activeElement === box.current) box.current?.select();
  }, [path]);
  const go = (dir?: string) => {
    edited.current = false;
    void browse(dir).then(
      (r) => {
        setAt(r);
        if (!edited.current) setPath(r.dir);
        setError(undefined);
      },
      (e: Error) => setError(e.message),
    );
  };
  useEffect(() => go(), []);
  const pick = () => void open(path).then(onClose, (e: Error) => setError(e.message));
  return (
    <div className="help-back" onClick={onClose}>
      <div className="help folder-picker" role="dialog" aria-label="Open folder" onClick={(e) => e.stopPropagation()}>
        <h3>Open folder</h3>
        <p className="muted">Added to the explorer as a root of its own, read-only. Boards (.kicad_pcb) open in a layout view; other files as text.</p>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            pick();
          }}
        >
          <input ref={box} value={path} onChange={(e) => ((edited.current = true), setPath(e.target.value))} aria-label="Folder path" autoFocus />
          <button type="button" onClick={() => go(path)}>Go</button>
        </form>
        <div className="folder-list">
          {at?.parent && <button onClick={() => go(at.parent)}>Up one folder</button>}
          {at?.dirs.map((d) => (
            <button key={d} onClick={() => go(`${at.dir.replace(/\/$/, "")}/${d}`)} onDoubleClick={() => void open(`${at.dir.replace(/\/$/, "")}/${d}`).then(onClose, (e: Error) => setError(e.message))}>
              📁 {d}
            </button>
          ))}
        </div>
        {error && <p className="error">{error}</p>}
        <div className="modal-actions">
          <button onClick={onClose}>Cancel</button>
          <button className="primary" onClick={pick}>Open</button>
        </div>
      </div>
    </div>
  );
}
