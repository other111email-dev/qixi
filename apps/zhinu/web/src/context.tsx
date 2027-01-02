/**
 * State shared by every panel (schematic views, files, agents, chat), so
 * panels can be tiled or popped out into other windows and still
 * show the same live design.
 */
import { said } from "@zhinu/core/words";
import { onCellRenamed } from "./cell-renames.ts";
import { cellKeyOf, cellNameOf, effectiveRoots, type ExplorerRoot, type ExplorerRoots, type ExplorerRootsState, rootKey, RELEASE_BLOCKED, bomCsvOf, checksLine, configChecks, type ErcViolation, runErc, type FolderListing, type ListedFile, type Keymap, migratePrefs, type Prefs, prefsNow, pushRecent, resolveKeymap, type Actor, computeNetlist, plainNetlistText, NETLIST_FILE, NetlistCache, type FileMap, type NetlistResult, type Project, saveProject, sheetPaths, sheetInstances, tooManyPagesToWalk, childSheets, whiteboardPaths, type FeaturesState, UNITS_DIR, designPathOfCellPath, cellOfDesignDir } from "@zhinu/core";
import { mergeDockLayouts } from "./dock-memory.ts";
import { cellRows } from "./cell-rows.ts";
import { darkTheme, lightTheme, type Theme } from "@zhinu/render";
import { createContext, type ReactNode, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import { signalOutcome } from "@qixi/workbench/companion";
import { type FileEntry, KB_ROOT_NAME, kbRootDetail, savingPrefs, useWalkthroughKeys } from "@qixi/workbench";
import { cellLoaded, noCellOpen, type DesignSource, useDesignSource } from "./live.ts";
import { countPageMade } from "./cell-loaded.ts";
import { type OverlayColors, overlayColors } from "./overlays.ts";
import { type ThemeChoice, useTheme } from "@qixi/ui";
import { runInChat } from "./chat-queue.ts";

export const KNOWLEDGE_README = `The design's knowledge (D0028).

Facts about parts, pins and nets: what each is for (role), how it works
(behaviour), where to probe and which run or person gives the value (probe), and
what fails and how it shows (failure). Each fact records who wrote it and
whether a person has verified it (D0016), and is marked out of date when
its part's value or its net's wiring changes.

  knowledge/<kind>.jsonl                      where the facts are saved, all of the cell's knowledge, one file per kind
                                              (roles, groups, chains, behaviour, probes, fmea, answers, talk, notes;
                                              Q0037, Q0042), each change in knowledge/history/
  views/schematic/derived/netlist.json        generated: the plain netlist (parts, pins,
                                              nets; no facts in it: D0506). The facts
                                              point at the schematic's parts and pins;
                                              \`zhinu netlist <cell> --knowledge\` joins them

`;

export const GROUPS = [
  { name: "KiCad source", hint: "The original files, exactly as imported" },
  { name: "Zhinü project", hint: "How Zhinü stores this cell (what a save would write)" },
  { name: "knowledge", hint: "The cell's knowledge" },
];

/** How the Add a cell form opens (batch 26 d9, D0471): Find a cell's Create "<typed>"… fills the name. */
export interface NewCellAsk {
  name?: string;
  way?: "new" | "import" | "kicad" | "example";
  /**
   * Open the new cell in the window in front: asked from a window's own cell pill, which switches that window (D0488).
   * From the Workspace (its Find a cell…, its Add a cell… link) the cell only joins the Workspace (batch 30 e6, D0500).
   */
  open?: boolean;
}

export interface Zhinu {
  src: DesignSource;
  project?: Project;
  theme: Theme;
  dark: boolean;
  themeChoice: ThemeChoice;
  setThemeChoice(c: ThemeChoice): void;
  oc: OverlayColors;
  netlist?: NetlistResult;
  netOfPin: Map<string, string>;
  instances: ReturnType<typeof sheetInstances>;
  /** Sheet file key → its saved path in the Zhinü project (project.json's `sheets`). */
  sheetPaths: Record<string, string>;
  files: FileEntry[];
  /** Explorer groups (live: the roots the person chose, D0139, on the real folders on disk, D0040; offline: generated previews). */
  groups: ExplorerGroup[];
  /** The explorer's roots (D0139): the list in use, where it comes from, and how to change it. */
  roots: { list: ExplorerRoot[]; showDesignRoot: boolean; from: "person" | "team" | "default"; canShare: boolean };
  /** Use these roots (this person's own list). */
  setRoots(next: ExplorerRoots): void;
  /** Make the roots in use the workspace's shared list (everyone's default) and follow it. */
  shareRoots(): void;
  /** Drop this person's own list: follow the workspace's. */
  useSharedRoots(): void;
  /** Where the open design's folder is in the workspace's tree ("projects/p/x/views/schematic"; "…/hardware" before kbSchemaVersion 6), when the workspace or product root shows it (D0139, D0156). */
  designInWorkspace?: string;
  /** The open cell's folder in the knowledge base ("projects/p/x"), when it is in one (D0497): the Plot window lists its files first. */
  cellInKb?: string;
  /** The open design's product, when the explorer shows it as a root (D0156): its name, folder in the workspace, and the design's folder inside it ("hardware"). */
  product?: { name: string; dir: string; designPath: string };
  /** A file of the open design's folder: its path in that folder ("sims/main.cir"), from either root (D0139). */
  designPathOf(fileId: string): string | undefined;
  /** Folders opened in the explorer (VS Code's Open Folder, read-only, D0072): its folder roots. */
  folders: string[];
  openFolder(dir: string): Promise<void>;
  closeFolder(dir: string): void;
  fileText(id: string): string;
  authorOf(id: string): Actor | undefined;
  /** Walkthrough being played (shown in the main schematic view). */
  playing?: { id: string; step: number };
  setPlaying(p: { id: string; step: number } | undefined): void;
  /** "Minimise / show all notes" requests. */
  bulk?: { minimise: boolean; key: number };
  setBulk(b: { minimise: boolean; key: number }): void;
  /** Open a file panel, optionally at a line (set by the dock layout). */
  /** `lines`: 0-based first and last line to highlight (D0142). */
  openFile(id: string, line?: number, place?: "tab" | "window", lines?: [number, number]): void;
  sheetName(path: string): string;
  /** The person's preferences (hotkeys, toolbar; D0035): from the session server, or this browser when offline. */
  prefs: Prefs;
  keymap: Keymap;
  setPrefs(patch: Prefs): void;
  /** The server's prefs have arrived (until then `prefs` is this browser's copy; batch 36 q2 restores the dock only then). */
  prefsLive: boolean;
  /** The Add a cell form (batch 26 d9, D0471; was D0039's name box): a name already typed, and which way in. */
  askNewDesign(opts?: NewCellAsk): void;
  newDesignAsk: false | NewCellAsk;
  setNewDesignAsk(open: boolean | NewCellAsk): void;
  /** Keep or drop every pending change of agents' proposals (D0041). */
  decideProposals(decision: "accepted" | "rejected"): void;
  /** Export the open design to KiCad and report where and whether KiCad's check passed. */
  exportKicad(force?: boolean): void;
  /**
   * Electrical rules check (D0046): toggled by its hotkey; while on, its
   * markers follow every edit. Runs in the page, so it works offline.
   */
  erc: ErcViolation[] | undefined;
  toggleErc(): void;
  /** Download the bill of materials as CSV (D0047); works offline. */
  downloadBom(): void;
  /** Bring back edits made in KiCad (D0052). */
  reimportKicad(): void;
  /** The import / export wizard for other tools that is open (D0054). */
  interop?: "import" | "export";
  /** `files`: dropped on the window, handed to the import wizard (D0112). */
  setInterop(which: "import" | "export" | undefined, files?: File[]): void;
  /** Files dropped on the window, for the import wizard. */
  dropped?: File[];
  /** The hotkey list (?) is open. */
  helpOpen: boolean;
  setHelpOpen(open: boolean): void;
  /** Modules (D0127): which add-ons are on in the session's workspace (none offline: add-ons need the session). */
  features?: FeaturesState;
  /** Whether an add-on is on. */
  has(id: string): boolean;
}

/** One root of the explorer (D0139). `key` matches FileEntry.group. */
export interface ExplorerGroup {
  key?: string;
  name: string;
  /** One short line under the root (its path, D0448). */
  hint: string;
  /** The longer explanation, in the root's tooltip (D0448). */
  detail?: string;
  onReveal?: () => void;
  action?: { label: string; title: string; run(): void };
  /** Starts collapsed, like the whole knowledge base under the product root (D0156). */
  collapsed?: boolean;
  /** Tooltips for folders of this root, by path (the derived Units folder, D0156). */
  folderTitles?: Record<string, string>;
  /** The folder the root shows now, when it can change (the product root follows the open design, D0156): a change resets its open folders. */
  folder?: string;
}

/** The derived folder of the product root that lists its units (D0156); their files stay in production/units/<serial>/. */
export const UNITS_FOLDER = "Units";

/** Add-ons that work in the page with no server (D0127): offline they are shown, since there is no workspace setting. */
const IN_PAGE_ADDONS = new Set(["interop", "session-map"]);

const PREFS_KEY = "zhinu.prefs";
function localPrefs(): Prefs {
  try {
    return migratePrefs(JSON.parse(localStorage.getItem(PREFS_KEY) ?? "{}") as Prefs);
  } catch {
    return {};
  }
}

const Ctx = createContext<Zhinu | null>(null);
/** For a window on a cell of its own (cell-scope.tsx, D0456): the same context with that cell's design in it. */
export const ZhinuContext = Ctx;

/** What a design adds to the context (its hierarchy, nets, saved paths, sheet names): the page's and each window's own (D0456). */
export function useDesignDerived(project: Project | undefined) {
  // A design with too many pages to walk (D0469's guard) gets no instance list and no netlist here, instead of hanging.
  const walkable = useMemo(() => !!project && !tooManyPagesToWalk(project), [project?.sheets]);
  const instances = useMemo(() => (project && walkable ? sheetInstances(project) : []), [project?.sheets, walkable]);
  // Each page's connectivity is kept between edits (e15, D0487): after a drag only the dragged page is rebuilt.
  const netPages = useMemo(() => new NetlistCache(), []);
  const netlist = useMemo(() => (project && walkable ? computeNetlist(project, netPages) : undefined), [project?.sheets, walkable]);
  const netOfPin = useMemo(() => {
    const m = new Map<string, string>();
    for (const n of netlist?.nets ?? []) for (const x of n.nodes) m.set(`${x.ref}.${x.pin}`, n.name);
    return m;
  }, [netlist]);
  const savedPaths = useMemo(() => (project ? sheetPaths(project) : {}), [project?.sheets]);
  const sheetNameOf = useCallback((p: string): string => {
    if (!project) return p;
    const inst = instances.find((i) => i.path === p);
    if (!inst?.parent) return project.name;
    const parentDoc = project.sheets[instances.find((i) => i.path === inst.parent!.path)!.file]!;
    // A sheet box, or a symbol with a schematic behind it (D0166).
    return childSheets(parentDoc, project, inst.parent.path).find((s) => s.uuid === inst.parent!.sheetUuid)?.name ?? inst.file;
  }, [project, instances]);
  return { instances, netlist, netOfPin, savedPaths, sheetNameOf };
}

export function useZhinu(): Zhinu {
  const z = useContext(Ctx);
  if (!z) throw new Error("useZhinu outside ZhinuProvider");
  return z;
}

export function ZhinuProvider({ children, openFile }: { children: ReactNode; openFile: (id: string, line?: number, place?: "tab" | "window", lines?: [number, number]) => void }) {
  const { choice, setChoice, dark } = useTheme();
  const src = useDesignSource(new URLSearchParams(location.search).get("design") ?? "");
  const { project, sources } = src;
  // With the cell it is of: a guide and Make it real have the same id in every cell, and another cell's card isn't this one's.
  const [played, setPlayed] = useState<{ id: string; step: number; cell?: string }>();
  const cellNow = src.designId;
  const setPlaying = useCallback((p: { id: string; step: number; cell?: string } | undefined) => setPlayed(p && { ...p, cell: p.cell ?? cellNow }), [cellNow]);
  // The same cell under its new id (Qixi Q0084): its walkthrough plays on.
  useEffect(() => onCellRenamed((r) => setPlayed((p) => (p?.cell === r.from ? { ...p, cell: r.to } : p))), []);
  const playing = played?.cell === cellNow ? played : undefined;
  const [bulk, setBulk] = useState<{ minimise: boolean; key: number }>();
  const [helpOpen, setHelpOpen] = useState(false);
  // Live: the open design's real folders (D0040), re-listed when Zhinü saves or exports.
  const [disk, setDisk] = useState<FolderListing>();
  const [diskText, setDiskText] = useState<Map<string, string>>(new Map());
  // Once the cell has loaded (batch 41 z1): listed when the page moved to another cell but before its state came, it
  // was asked twice per open (on the switch and on "opened") and waited in front of the cell's state.
  // With no cell open the knowledge base is the listing ("" here): Files showed the stand-in's three groups on a new server.
  const filesFor = src.client && (cellLoaded(src) || noCellOpen(src)) ? src.designId : undefined;
  const loadedNow = useRef(filesFor);
  loadedNow.current = filesFor;
  // The session has answered files.list at least once on this connection (batch 41 fx7). Until then a live page has
  // no listing yet and waits for it: the offline stand-in below (the project as it would be saved, the plain netlist)
  // cost 1.5 s of the page's work on video's cold open once z1 asked for the listing after the cell's state.
  const [listed, setListed] = useState(false);
  useEffect(() => {
    const c = src.client;
    if (!c) {
      setListed(false);
      return setDisk(undefined);
    }
    if (filesFor === undefined) return;
    const load = () => {
      setDiskText(new Map());
      void c.call("files.list", {}).then(setDisk, () => setDisk(undefined)).finally(() => setListed(true));
    };
    load();
    // kbChanged (Niulang D0052): an item folder made or removed in the workspace by anyone shows in Files.
    // "opened" for the cell shown (read again from disk, F1): list again; another cell's is listed once it has loaded.
    const offs = [c.on("files", load), c.on("opened", (e) => { if (e.designId === loadedNow.current) load(); }), c.on("kbChanged", (k) => { if (k.items.created.length || k.items.removed.length) load(); })];
    return () => offs.forEach((off) => off());
  }, [src.client, filesFor]);
  // Modules (D0127): which add-ons are on, and agents' requests waiting for a person.
  const [features, setFeatures] = useState<FeaturesState>();
  useEffect(() => {
    const c = src.client;
    if (!c) return setFeatures(undefined);
    let live = true;
    void c.call("features.list", {}).then((f) => live && setFeatures(f), () => live && setFeatures(undefined));
    const offs = [c.on("features", (f) => setFeatures(f)), c.on("featuresPending", (pending) => setFeatures((f) => (f ? { ...f, pending } : f)))];
    return () => {
      live = false;
      offs.forEach((off) => off());
    };
  }, [src.client]);
  const onSet = useMemo(() => new Set(features?.on ?? []), [features]);
  const loadingDisk = useMemo(() => new Set<string>(), [diskText]);
  const readDisk = (id: string): string => {
    const cached = diskText.get(id);
    if (cached !== undefined) return cached;
    if (src.client && !loadingDisk.has(id)) {
      loadingDisk.add(id);
      const [, root, ...rest] = id.split(":");
      void src.client
        .call("files.read", { root: root as "design" | "source" | "workspace", path: rest.join(":") })
        .then((r) => r.text, (e: Error) => `(couldn't read this file: ${e.message})`)
        .then((text) => setDiskText((m) => new Map(m).set(id, text)));
    }
    return "Loading…";
  };
  // The explorer's roots (D0139): the person's own list, else the workspace's shared one, else the default.
  // Folders opened before D0139 were kept in this browser ("zhinu-folders"): they stay as folder roots until the person edits the list.
  const [rootsState, setRootsState] = useState<ExplorerRootsState>();
  // An answer read before a change was saved must not come after it and take the change off the screen (batch 46).
  const rootsRead = useRef(0);
  const [legacyFolders, setLegacyFolders] = useState<string[]>(() => {
    try {
      return JSON.parse(localStorage.getItem("zhinu-folders") ?? "[]") as string[];
    } catch {
      return [];
    }
  });
  useEffect(() => {
    const c = src.client;
    if (!c) return setRootsState(undefined);
    let live = true;
    const load = () => {
      const n = ++rootsRead.current, newest = () => live && n === rootsRead.current;
      void c.call("explorer.roots.get", {}).then((r) => newest() && setRootsState(r), () => newest() && setRootsState(undefined));
    };
    load();
    const off = c.on("files", load);
    return () => {
      live = false;
      off();
    };
  }, [src.client]);
  const eff = useMemo(() => {
    const e = effectiveRoots(rootsState?.shared, rootsState?.person);
    const have = new Set(e.roots.roots.map(rootKey));
    const extra: ExplorerRoot[] = legacyFolders.filter((d) => !have.has(`folder:${d}`)).map((dir) => ({ kind: "folder" as const, dir }));
    return { ...e, roots: { ...e.roots, roots: [...e.roots.roots, ...extra] } };
  }, [rootsState, legacyFolders]);
  const setRoots = (next: ExplorerRoots) => {
    const c = src.client;
    if (!c) return;
    void c.call("explorer.roots.set", { roots: next }).then((r) => {
      rootsRead.current++;
      setRootsState(r);
      // The browser's old list is in the person's own list now.
      setLegacyFolders([]);
      try {
        localStorage.removeItem("zhinu-folders");
      } catch {
        /* private mode */
      }
    }, (e: Error) => toast(e.message));
  };
  const shareRoots = () => {
    const c = src.client;
    if (!c) return;
    void c.call("explorer.roots.setShared", { roots: eff.roots }).then(() => c.call("explorer.roots.set", { roots: null })).then((r) => {
      rootsRead.current++;
      setRootsState(r);
      setLegacyFolders([]);
      toast("These roots are now the knowledge base's: everyone without their own list sees them (_kb/explorer.json).");
    }, (e: Error) => toast(e.message));
  };
  const useSharedRoots = () => {
    const c = src.client;
    if (!c) return;
    void c.call("explorer.roots.set", { roots: null }).then((r) => {
      rootsRead.current++;
      setRootsState(r);
      setLegacyFolders([]);
      try {
        localStorage.removeItem("zhinu-folders");
      } catch {
        /* private mode */
      }
    }, (e: Error) => toast(e.message));
  };
  const folders = useMemo(() => eff.roots.roots.flatMap((r) => (r.kind === "folder" ? [r.dir] : [])), [eff]);
  const [folderFiles, setFolderFiles] = useState<Map<string, { path: string; size: number }[]>>(new Map());
  useEffect(() => {
    const c = src.client;
    if (!c) return;
    for (const dir of folders) {
      void c.call("folder.list", { dir }).then(
        (r) => setFolderFiles((m) => new Map(m).set(dir, r.files)),
        () => setFolderFiles((m) => new Map(m).set(dir, [])),
      );
    }
  }, [src.client, folders.join("\n")]);
  const openFolder = async (dir: string) => {
    const c = src.client;
    if (!c) throw new Error("Opening folders needs the Qixi server (it reads them for the page)");
    const r = await c.call("folder.list", { dir });
    setFolderFiles((m) => new Map(m).set(r.dir, r.files));
    if (!folders.includes(r.dir)) setRoots({ ...eff.roots, roots: [...eff.roots.roots, { kind: "folder", dir: r.dir }] });
  };
  const closeFolder = (dir: string) => setRoots({ ...eff.roots, roots: eff.roots.roots.filter((x) => !(x.kind === "folder" && x.dir === dir)) });
  const folderGroup = (dir: string) => `folder:${dir}`;
  const baseName = (dir: string) => dir.split(/[\\/]/).filter(Boolean).pop() ?? dir;
  const inside = (dir: string, root: string) => dir === root || dir.startsWith(`${root.replace(/[\\/]$/, "")}/`);
  // The open design inside the workspace's tree (D0139): revealed there instead of shown twice;
  // or inside its product's root (D0156), the folder above it, which follows the open design.
  const workspaceShown = !!disk?.kb && eff.roots.roots.some((r) => r.kind === "kb");
  const productDir = disk?.kb && disk.product && eff.roots.roots.some((r) => r.kind === "product") ? disk.product.dir : undefined;
  const designInWorkspace = (workspaceShown || productDir) && disk?.design?.exists && disk.kb && inside(disk.design.dir, disk.kb.dir) && disk.design.dir !== disk.kb.dir ? disk.design.dir.slice(disk.kb.dir.replace(/[\\/]$/, "").length + 1) : undefined;
  const product = productDir && designInWorkspace?.startsWith(`${productDir}/`) ? { name: disk!.product!.name, dir: productDir, designPath: designInWorkspace.slice(productDir.length + 1) } : undefined;
  // Qixi Q0008: in a schematic view, derived/ holds the design's circuit.cir, exports/… and sims/faults/….
  const schematicView = !!disk?.design?.dir && /[\\/]views[\\/]schematic[\\/]?$/.test(disk.design.dir);
  const inView = (rel: string) => (schematicView && rel.startsWith("derived/") ? designPathOfCellPath(`views/schematic/${rel}`) : rel);
  const designPathOf = (id: string): string | undefined => {
    if (id.startsWith("disk:design:")) return inView(id.slice("disk:design:".length));
    if (designInWorkspace && id.startsWith(`disk:workspace:${designInWorkspace}/`)) return inView(id.slice(`disk:workspace:${designInWorkspace}/`.length));
    // Qixi Q0008: the design is its cell's schematic view; its sim decks are the spice view's, its knowledge in the view.
    const cell = designInWorkspace?.endsWith("/views/schematic") ? designInWorkspace.slice(0, -"/views/schematic".length) : undefined;
    if (cell && id.startsWith(`disk:workspace:${cell}/`)) return designPathOfCellPath(id.slice(`disk:workspace:${cell}/`.length));
    return undefined;
  };
  const readFolder = (id: string): string => {
    const cached = diskText.get(id);
    if (cached !== undefined) return cached;
    if (src.client && !loadingDisk.has(id)) {
      loadingDisk.add(id);
      const { dir, path } = folderFileOf(id);
      void src.client
        .call("folder.read", { dir, path })
        .then((r) => r.text, (e: Error) => `(couldn't read this file: ${e.message})`)
        .then((text) => setDiskText((m) => new Map(m).set(id, text)));
    }
    return "Loading…";
  };
  // A sheet's KiCad source, fetched when it's first shown (D0197).
  const loadingSource = useMemo(() => new Set<string>(), [src.designId]);
  const readSource = (file: string): string => {
    const text = sources.get(file);
    if (text !== undefined) return text;
    if (!src.client || src.client.hello.connection === "local" || loadingSource.has(file)) return "";
    loadingSource.add(file);
    void src.loadSource(file);
    return "Loading…";
  };
  const [newDesignAsk, setNewDesignAskState] = useState<false | NewCellAsk>(false);
  const setNewDesignAsk = useCallback((open: boolean | NewCellAsk) => setNewDesignAskState(open === true ? {} : open), []);
  const [interop, setInteropState] = useState<"import" | "export">();
  const [dropped, setDropped] = useState<File[]>();
  const setInterop = (which: "import" | "export" | undefined, files?: File[]) => {
    setDropped(files);
    setInteropState(which);
  };
  const [ercOn, setErcOn] = useState(false);
  const erc = useMemo(() => (ercOn && project && !tooManyPagesToWalk(project) ? runErc(project) : undefined), [ercOn, project?.sheets]);
  const toggleErc = () => {
    if (!project) return;
    if (ercOn) return setErcOn(false), toast("Electrical check off.");
    if (tooManyPagesToWalk(project)) return void toast("This design has too many pages to check here (D0469).");
    setErcOn(true);
    const v = runErc(project);
    const errors = v.filter((x) => x.severity === "error").length;
    signalOutcome(errors === 0, "erc");
    toast(v.length ? `Electrical check: ${errors} error${errors === 1 ? "" : "s"}, ${v.length - errors} warning${v.length - errors === 1 ? "" : "s"}, marked on the schematic. Same rules as KiCad's ERC.` : "Electrical check: no problems found (same rules as KiCad's ERC).");
  };
  const toast = (text: string) => window.dispatchEvent(new CustomEvent("zhinu-toast", { detail: said(text) }));
  const exportKicad = useCallback((force = false) => {
    if (!src.client) return toast("Exporting needs the session server.");
    toast("Exporting to KiCad…");
    src.client
      .call("cell.export", force ? { force } : {})
      .then((r) => {
        signalOutcome(!r.check || r.check.ok, "export");
        toast(
          src.client?.hello.connection === "local"
            ? `Downloaded ${r.files[0]}: unzip it and open the .kicad_pro in KiCad.`
            : `Exported to ${r.dir} (${r.files[0]}).${r.notes ? ` Notes: ${r.notes}.` : ""} ${r.check ? `${r.check.ok ? "✓" : "✗"} ${r.check.message}.` : "kicad-cli isn't installed, so it wasn't checked."}${r.board ? ` ${r.board.message}.` : ""}${r.rules ? ` ${r.rules.message}.` : ""}`,
        );
      })
      .catch((e: Error) => {
        // The release rules stop exports while there are blockers (D0087): the person may export anyway.
        if (e.message.startsWith(RELEASE_BLOCKED)) {
          runInChat("/check");
          if (window.confirm(`${e.message}\n\nExport anyway?`)) exportKicad(true);
          return;
        }
        signalOutcome(false, "export");
        toast(`Export failed: ${e.message}`);
      });
  }, [src.client]);
  const [prefs, setPrefsState] = useState<Prefs>(localPrefs);
  /** The server's prefs have arrived (Recent is written only then, so a local copy never shortens the server's). */
  const [prefsLive, setPrefsLive] = useState(false);
  // Live: the server keeps them (the chat agent can change them); every change arrives as a "prefs" event.
  useEffect(() => {
    const c = src.client;
    if (!c) return;
    setPrefsLive(false);
    void c.call("prefs.get", {}).then((p) => (setPrefsState(p), setPrefsLive(true))).catch(() => undefined);
    const offs = [
      c.on("prefs", setPrefsState),
      // A cell got another id (Qixi Q0084): the Workspace and Recent shown here go on with it (the session gives them so).
      c.on("cellId", (e) => {
        setPrefsState((p) => prefsNow(p, (id) => (id === e.from ? e.to : id)));
        if (e.note && (c.hello.designId === e.to || c.hello.designId === e.from)) toast(e.note);
      }),
      c.on("opened", (e) => { if (e.note) toast(e.note); }),
    ];
    return () => offs.forEach((off) => off());
  }, [src.client]);
  // An agent starts a walkthrough here (D0193): the server sends it to this one window only. A window the
  // person isn't looking at doesn't start it; it says how to watch it instead.
  useEffect(() => {
    const c = src.client;
    if (!c) return;
    return c.on("play", ({ walkthrough, step, item, cell }) => {
      if (item) return; // an assembly's, for a Niulang window (Niulang 0260)
      if (document.visibilityState === "visible") setPlaying({ id: walkthrough, step, ...(cell ? { cell } : {}) });
      else toast("An agent made a walkthrough for you: /play in the chat (or right-click the schematic) to watch it.");
    });
  }, [src.client, setPlaying]);
  useWalkthroughKeys(!!playing, { stop: () => setPlaying(undefined) }); // Esc stops it (D0193)
  const setPrefs = useCallback(
    (patch: Prefs) => {
      // The dock layout is a patch per cell (D0520): merged here as the server merges it, so the other cells' stay.
      const next = { ...prefs, ...patch, ...(patch.dockLayouts ? { dockLayouts: mergeDockLayouts(prefs.dockLayouts, patch.dockLayouts) } : {}) };
      setPrefsState(next);
      try {
        localStorage.setItem(PREFS_KEY, JSON.stringify(next));
      } catch {
        /* private mode */
      }
      void savingPrefs(patch, src.client?.call("prefs.set", { prefs: patch }));
    },
    [prefs, src.client],
  );
  // The front cell goes to the front of Recent (per person, in prefs): the Workspace's order and the cell search's
  // "opened 2 min ago" (batch 26 d4, D0469; D0361 kept Recent for the old dropdown, which went in L7).
  useEffect(() => {
    const id = src.designId;
    if (!id || !src.client || !prefsLive || id.startsWith("device:")) return;
    const cur = prefs.recent?.zhinu ?? [];
    if (cur[0]?.id === id && Date.now() - Date.parse(cur[0].at) < 60_000) return;
    setPrefs({ recent: { ...(prefs.recent ?? {}), zhinu: pushRecent(cur, id, new Date().toISOString()) } });
  }, [src.designId, src.client, prefsLive]);
  const keymap = useMemo(() => {
    try {
      return resolveKeymap(prefs.keymap);
    } catch {
      return resolveKeymap();
    }
  }, [prefs.keymap]);

  // Recompute only when the circuit changes (overlay changes leave `sheets` untouched).
  const { instances, netlist, netOfPin, savedPaths, sheetNameOf } = useDesignDerived(project);
  // The Zhinü project's files and the plain netlist (D0506), made when something reads them, not on every change (D0197):
  // for vme-wren that was 54 MB of strings and 5.7 s of work after every edit, overlay or presence note.
  const lazy = useRef<{ project?: Project; native?: FileMap; netlistText?: string }>({});
  if (lazy.current.project !== project) lazy.current = { ...(project ? { project } : {}) };
  const nativeFiles = (): FileMap => (lazy.current.native ??= project ? saveProject(project) : {});
  const netlistText = (): string | undefined => (project && netlist ? (lazy.current.netlistText ??= plainNetlistText(project, netlist)) : undefined);
  const listingDue = !!src.client && !disk && !listed;
  const files = useMemo<FileEntry[]>(() => {
    const out: FileEntry[] = [];
    // Sheet files open as their schematic (D0072): saved path → sheet → its first copy in the hierarchy.
    // A sheet used twice (e.g. two channels) has a copy per use; the first opens on click, the menu lists all.
    const copiesOf = (file: string) => instances.filter((i) => i.file === file).map((i) => ({ path: i.path, name: sheetNameOf(i.path) }));
    const fileOfSaved = new Map(Object.entries(savedPaths).map(([file, path]) => [path, file]));
    // Saved sheet files, and KiCad's own sheet files (shown as Zhinü's copy of the same sheets).
    const withSheet = (e: FileEntry, path: string): FileEntry => {
      const copies = copiesOf(fileOfSaved.get(path) ?? path);
      const wb = e.id.startsWith("disk:source:") ? undefined : whiteboards.get(path);
      const w = wb ? { ...e, whiteboard: wb.id } : e;
      return copies.length ? { ...w, sheet: copies[0]!.path, ...(copies.length > 1 ? { copies } : {}) } : w;
    };
    // The open design's whiteboards (D0142), by their path in the design, wherever the file is listed (D0185).
    const whiteboards = whiteboardPaths(project?.sketches);
    for (const dir of folders) for (const f of folderFiles.get(dir) ?? []) out.push({ id: `folder:${encodeURIComponent(dir)}:${f.path}`, group: folderGroup(dir), path: f.path, lang: /\.(json|jsonl)$/.test(f.path) ? "json" : /\.kicad_(sch|sym|pcb|pro|prl)$|-lib-table$/.test(f.path) ? "sexpr" : "text", size: f.size, folder: dir });
    if (disk) {
      const lang = (p: string): FileEntry["lang"] => (/\.(json|jsonl)$/.test(p) ? "json" : /\.kicad_(sch|sym|pcb|pro|prl)$|-lib-table$/.test(p) ? "sexpr" : "text");
      // A plottable file and its time (D0497): what the Plot window lists.
      const plot = (f: ListedFile) => (f.plot ? { plot: true as const, ...(f.mtime !== undefined ? { mtime: f.mtime } : {}) } : {});
      for (const f of disk.design?.files ?? []) out.push(withSheet({ id: `disk:design:${f.path}`, group: "design", path: f.path, lang: lang(f.path), size: f.size, ...(f.addon ? { addon: f.addon } : {}), ...plot(f) }, f.path));
      for (const f of disk.source?.files ?? []) out.push(withSheet({ id: `disk:source:${f.path}`, group: "source", path: f.path, lang: lang(f.path), size: f.size }, f.path));
      // The whole knowledge base (D0108): the workspace's tree, read-only here; the open design's sheets in it open as schematics (D0139).
      const pre = designInWorkspace ? `${designInWorkspace}/` : undefined;
      // The project root (D0156, D0366): the same files (same ids) under projects/<project>/, and its units' folders as a derived Units folder.
      const prodPre = product ? `${product.dir}/` : undefined;
      const unitOf = new Map((product ? disk.product!.units : []).map((u) => [`${UNITS_DIR}/${u.serial}/`, u.serial]));
      for (const f of disk.kb?.files ?? []) {
        const e: FileEntry = { id: `disk:workspace:${f.path}`, group: "kb", path: f.path, lang: lang(f.path), size: f.size, ...(f.addon ? { addon: f.addon } : {}), ...plot(f) };
        // The open cell's whiteboards are in chat/whiteboards/, each naming its cell (D0468): they open as the whiteboard.
        // The cell folder's name: `<cell>/views/schematic` (Qixi Q0008) or `<cell>/hardware` (before).
        // `item` is `<project>/<cell>` (M review fix 1), or the folder name in a file written before.
        const cellPath = designInWorkspace ? cellOfDesignDir(designInWorkspace) : undefined;
        const ofCell = (item: string) => !!cellPath && (item === cellKeyOf(cellPath) || item === cellNameOf(cellPath));
        const board = f.whiteboard && ofCell(f.whiteboard.item) && project?.sketches[f.whiteboard.id] ? f.whiteboard.id : undefined;
        const mapped = pre && f.path.startsWith(pre) ? withSheet(e, f.path.slice(pre.length)) : board ? { ...e, whiteboard: board } : e;
        out.push(mapped);
        if (prodPre && f.path.startsWith(prodPre)) out.push({ ...mapped, group: "product", path: f.path.slice(prodPre.length) });
        else if (unitOf.size && f.path.startsWith(`${UNITS_DIR}/`)) {
          const at = f.path.indexOf("/", `${UNITS_DIR}/`.length);
          const serial = at > 0 ? unitOf.get(f.path.slice(0, at + 1)) : undefined;
          if (serial) out.push({ ...e, group: "product", path: `${UNITS_FOLDER}/${serial}/${f.path.slice(at + 1)}` });
        }
      }
      return out;
    }
    for (const [path, text] of sources) out.push(withSheet({ id: `kicad/${path}`, group: "KiCad source", path, lang: "sexpr", size: text.length }, path));
    // A live page whose listing is on its way: nothing made here (it comes in a moment, batch 41 fx7).
    if (listingDue) return out;
    // Without the disk listing (no server): the Zhinü project as it would be saved, made here.
    if (project) countPageMade("files");
    const native = nativeFiles();
    const plain = netlistText();
    for (const [path, text] of Object.entries(native)) out.push(withSheet({ id: `zhinu/${path}`, group: "Zhinü project", path, lang: path.endsWith(".json") || path.endsWith(".jsonl") ? "json" : "text", size: text.length }, path));
    out.push({ id: "knowledge/README.md", group: "knowledge", path: "README.md", lang: "text", size: KNOWLEDGE_README.length });
    if (plain) out.push({ id: `zhinu/derived/${NETLIST_FILE}`, group: "Zhinü project", path: `derived/${NETLIST_FILE}`, lang: "json", size: plain.length });
    return out;
  }, [sources, listingDue, disk ? undefined : project, disk ? undefined : netlist, savedPaths, instances, project?.sheets, project?.sketches, disk, folders, folderFiles, designInWorkspace, product?.dir]);
  const home = (p: string) => p.replace(/^\/home\/[^/]+|^\/Users\/[^/]+/, "~");
  const reveal = (root: "design" | "source" | "kb") => () =>
    void src.client?.call("files.reveal", { root }).catch((e: Error) => window.dispatchEvent(new CustomEvent("zhinu-toast", { detail: e.message })));
  // The KiCad original: linked (re-import with Ctrl+Alt+I), unlinked, or gone (D0058).
  const setLinked = (linked: boolean) =>
    void src.client?.call("cell.setLinked", { linked }).then(
      () => toast(linked ? "Linked to the KiCad original again: Ctrl+Alt+I brings its changes in." : "Unlinked: Zhinü won't read the KiCad original any more. Its copy is complete on its own."),
      (e: Error) => toast(e.message),
    );
  const kicadOriginal = (s: NonNullable<FolderListing["source"]>) =>
    s.missing && !s.dir
      ? { key: "source", name: "KiCad original", hint: "Gone", detail: "The KiCad original is gone. Zhinü's copy is complete and opens on its own." }
      : s.linked
        ? { key: "source", name: "KiCad original", hint: `${home(s.dir)}${s.missing ? " (missing)" : ""}`, detail: `${home(s.dir)} (read-only: Zhinü never changes it). Linked: Ctrl+Alt+I brings in changes made in KiCad.${s.missing ? " The file is missing right now." : ""}`, onReveal: reveal("source"), action: { label: "Unlink", title: "Never read the KiCad original again: Zhinü's copy stands on its own", run: () => setLinked(false) } }
        : { key: "source", name: "KiCad original", hint: home(s.dir), detail: `${home(s.dir)}. Unlinked: Zhinü doesn't read it; its copy stands on its own.`, action: { label: "Link", title: "Allow bringing in changes made in KiCad (Ctrl+Alt+I)", run: () => setLinked(true) } };
  // The roots in the order the person chose (D0139); a root with nothing to show here is left out.
  const groups = useMemo((): ExplorerGroup[] => {
    // The listing is on its way: the knowledge base, not the stand-in for a page without a server.
    if (listingDue) return [{ key: "kb", name: KB_ROOT_NAME, hint: "" }];
    if (!disk) return [...GROUPS, ...folders.map((dir) => ({ key: folderGroup(dir), name: `📁 ${baseName(dir)}`, hint: `${home(dir)} (read-only)` }))];
    const designGroup = (label?: string): ExplorerGroup => ({
      key: "design",
      name: label ?? "Cell folder",
      hint: disk.design?.exists ? home(disk.design.dir) : "Not saved yet",
      ...(disk.design?.exists ? {} : { detail: `Not saved yet. Zhinü keeps its copy in ${home(disk.design?.dir ?? "the knowledge base")} once you change something.` }),
      ...(disk.design?.exists ? { onReveal: reveal("design") } : disk.workspace ? { onReveal: reveal("kb") } : {}),
    });
    const out: ExplorerGroup[] = [];
    const list = eff.roots.roots;
    // The open design's own root: when asked for, or when the workspace root can't show it (not a knowledge base, removed, or not saved yet).
    // Or when its folder is outside the knowledge base, so the knowledge base root can't show it. A cell not saved yet has
    // no folder to show: no root of its own (batch 26 d8, D0471: "make sure files shows just knowledge base only by default").
    const designOwn = disk.design && (eff.roots.showDesignRoot || list.some((r) => r.kind === "design") || (!designInWorkspace && disk.design.exists));
    if (designOwn && !list.some((r) => r.kind === "design")) out.push(designGroup());
    for (const r of list) {
      if (r.kind === "product" && product && disk.kb) {
        const units = disk.product!.units;
        out.push({
          key: "product",
          folder: product.dir,
          name: r.label ?? product.name,
          hint: `${home(disk.kb.dir)}/${product.dir}`,
          detail: `${home(disk.kb.dir)}/${product.dir}: the open project, with its cells (the open cell is ${product.designPath}/)${units.length ? `; Units lists the ${units.length} unit${units.length === 1 ? "" : "s"} built from it` : ""}. Opening a cell of another project shows that project here.`,
          onReveal: () => void src.client?.call("files.reveal", { root: "kb", path: product.dir }).catch((e: Error) => toast(e.message)),
          ...(units.length ? { folderTitles: { [UNITS_FOLDER]: "The units built from this project (their records are about one of its cells). Their files are in production/units/<serial>/ of the knowledge base.", ...Object.fromEntries(units.map((u) => [`${UNITS_FOLDER}/${u.serial}`, `${u.serial}${u.title ? `: ${u.title}` : ""} (${UNITS_DIR}/${u.serial}/)`])) } } : {}),
        });
      } else if (r.kind === "kb" && disk.kb) out.push({ key: "kb", name: r.label ?? KB_ROOT_NAME, hint: home(disk.kb.dir), detail: kbRootDetail(home(disk.kb.dir), designInWorkspace ? `. The open cell is ${designInWorkspace}.` : ""), onReveal: reveal("kb"), ...(product ? { collapsed: true } : {}) });
      else if (r.kind === "source" && disk.source && !(disk.workspace && disk.source.dir && inside(disk.source.dir, disk.workspace))) out.push({ ...kicadOriginal(disk.source), ...(r.label ? { name: r.label } : {}) });
      else if (r.kind === "design" && designOwn) out.push(designGroup(r.label));
      else if (r.kind === "folder") out.push({ key: folderGroup(r.dir), name: r.label ?? `📁 ${baseName(r.dir)}`, hint: home(r.dir), detail: `${home(r.dir)} (read-only)`, action: { label: "Close", title: "Remove this folder from the explorer (nothing is deleted)", run: () => closeFolder(r.dir) } });
    }
    return out;
  }, [disk, listingDue, src.client, eff, designInWorkspace, folders, product?.dir]);

  const value: Zhinu = {
    src,
    ...(project ? { project } : {}),
    theme: dark ? darkTheme : lightTheme,
    dark,
    themeChoice: choice,
    setThemeChoice: setChoice,
    oc: overlayColors(dark),
    ...(netlist ? { netlist } : {}),
    netOfPin,
    instances,
    sheetPaths: savedPaths,
    files,
    groups,
    roots: { list: eff.roots.roots, showDesignRoot: !!eff.roots.showDesignRoot, from: eff.from, canShare: !!rootsState?.canShare },
    setRoots,
    shareRoots,
    useSharedRoots,
    ...(designInWorkspace ? { designInWorkspace } : {}),
    ...(disk?.design?.cell ? { cellInKb: disk.design.cell } : {}),
    ...(product ? { product } : {}),
    designPathOf,
    folders,
    openFolder,
    closeFolder,
    fileText: (id) => id.startsWith("folder:") ? readFolder(id) : id.startsWith("disk:") ? readDisk(id) : (id.startsWith("kicad/") ? readSource(id.slice(6)) : id.startsWith("zhinu/") ? (id === `zhinu/derived/${NETLIST_FILE}` ? (netlistText() ?? "") : (nativeFiles()[id.slice(6)] ?? "")) : KNOWLEDGE_README),
    authorOf: (id) => project?.provenance[id]?.createdBy as Actor | undefined,
    ...(playing ? { playing } : {}),
    setPlaying,
    ...(bulk ? { bulk } : {}),
    setBulk,
    openFile,
    prefs,
    keymap,
    setPrefs,
    prefsLive,
    erc,
    toggleErc,
    ...(interop ? { interop } : {}),
    ...(dropped ? { dropped } : {}),
    setInterop,
    reimportKicad: () => {
      if (!src.client) return toast("Re-importing needs the session server.");
      toast("Reading the KiCad files…");
      src.client
        .call("cell.reimport", {})
        .then((r) => toast(r.summary.length ? `From KiCad (${r.from}): ${r.summary.slice(0, 6).join(", ")}${r.summary.length > 6 ? ` and ${r.summary.length - 6} more` : ""}.${r.keptFromZhinu ? ` Kept ${r.keptFromZhinu} thing${r.keptFromZhinu > 1 ? "s" : ""} made in Zhinü.` : ""} Ctrl+Z undoes it.` : `No changes in KiCad (${r.from}).`))
        .catch((e: Error) => toast(`Re-import failed: ${e.message}`));
    },
    downloadBom: () => {
      if (!project) return toast("Open a cell first.");
      // The shown config's BOM (BOM & configs, Qixi Q0022): what Export BOM… CSV writes; a Simulation only config has none.
      const t = cellRows.table(src.designId);
      const config = t ? cellRows.row(src.designId) : undefined;
      let text: string;
      try {
        text = bomCsvOf(project, t, config);
      } catch (e) {
        return toast((e as Error).message);
      }
      const url = URL.createObjectURL(new Blob([text], { type: "text/csv" }));
      const a = Object.assign(document.createElement("a"), { href: url, download: `${project.name} BOM${config ? ` ${config}` : ""}.csv` });
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 10_000);
      const check = configChecks(project, t, config);
      toast(`Bill of materials downloaded (${project.name} BOM.csv)${check.length ? `. ${checksLine(check)}` : ""}${src.client ? "; also kept in the cell's exports folder as bom.csv" : ""}.`);
    },
    helpOpen,
    setHelpOpen,
    ...(features ? { features } : {}),
    // Offline (no server, D0045) there is no workspace setting: add-ons that work in the page alone stay available.
    has: (id) => onSet.has(id) || (src.mode === "offline" && IN_PAGE_ADDONS.has(id)),
    // Offline the form still opens: a KiCad file from this device works without the server; New and Import say they need it.
    askNewDesign: (opts) => setNewDesignAsk(opts ?? {}),
    newDesignAsk,
    setNewDesignAsk,
    exportKicad,
    decideProposals: (decision) => {
      const open = Object.values(project?.proposals ?? {}).filter((p) => p.changes.some((c) => c.decision.status === "pending"));
      if (!open.length) return toast("No agent proposal is waiting.");
      if (!src.client) return;
      void src.client
        .call("dispatch", { commands: open.map((p) => ({ type: "proposal.decide", args: { proposal: p.uuid, changes: "all", decision } })) as never })
        .then(() => toast(decision === "accepted" ? "Kept the agent's changes." : "Dropped the agent's changes."))
        .catch((e: Error) => toast(e.message));
    },
    sheetName: sheetNameOf,
  };
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

/** The folder and path of an opened folder's file id ("folder:<dir, URI-encoded>:<path>"). */
export function folderFileOf(id: string): { dir: string; path: string } {
  const rest = id.slice("folder:".length);
  const i = rest.indexOf(":");
  return { dir: decodeURIComponent(rest.slice(0, i)), path: rest.slice(i + 1) };
}

/** Each file once. `files` lists a product's files more than once on purpose: under the workspace and the product root
 *  (same ids, D0156), and the open design's also as "disk:design:…" (another id, same file). With `designPathOf` (the
 *  context's), a design file is one file whatever its id; the first listing is kept (D0185). */
export function distinctFiles(files: readonly FileEntry[], designPathOf?: (id: string) => string | undefined): FileEntry[] {
  const seen = new Set<string>();
  return files.filter((f) => {
    const p = designPathOf?.(f.id);
    const k = p !== undefined ? `design:${p}` : f.id;
    return !seen.has(k) && !!seen.add(k);
  });
}
