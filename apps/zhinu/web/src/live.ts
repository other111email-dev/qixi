/**
 * Where the open design comes from:
 * - "live": a session on the dev/desktop server, shared with agents (D0004).
 *   Changes arrive as patches and are applied here, so every client stays in sync.
 *   Each window has its own open design (D0189): another window opening a
 *   different design doesn't switch this one; an agent working with this window does.
 * - "offline": no server (e.g. the phone web app): the design is imported in
 *   the browser (D0019, D0020); no agents. KiCad files opened from the device
 *   are kept there and edited with the engine running in the page (local.ts, D0051).
 *   Offline opens nothing by itself (D0076): the person picks a design kept on
 *   this device or opens a file, so a preview is never mistaken for the session.
 */
import { CELL_GONE, NO_SCHEMATIC, OPENING } from "./cell-loaded.ts";
import { LOCAL_PREFIX, localDesigns, localSession, openStored } from "./local.ts";
import { connectionLost, justReloaded, usePeopleHere, watchLine, watchTyping, whoami } from "@qixi/workbench";
import { movedText } from "./people.tsx";
import { type Actor, amongOthers, type CommandCall, connectSession, type KbCellInfo, type Methods, type PersonHere, type Presence, type Project, type SessionClient, SessionError, unshareLibSymbols, kbAddress } from "@zhinu/core";
import { importKicadSchematic } from "@zhinu/kicad-io";
import { applyPatches, enablePatches } from "immer";
import { useEffect, useRef, useState } from "react";
import { stillKept } from "./code/drafts.ts";
import { cellRenamed } from "./cell-renames.ts";
import { requestedRole } from "./role.ts";

enablePatches();

export interface DesignEntry {
  id: string;
  label: string;
  root?: string;
  /** Where it lives (cells.list, absolute): matched with Niulang's cells to open a view there (Q0029). */
  folders?: string[];
  /** An example's copy, where people sign in: who added it (cells.list, Q0074). */
  by?: string;
}

export interface ActivityItem {
  seq: number;
  actor: Actor;
  summary: string[];
  at: string;
}

export interface DesignSource {
  mode: "connecting" | "live" | "offline";
  me?: Actor;
  client?: SessionClient;
  designs: DesignEntry[];
  designId: string;
  open(id: string): void;
  /** Read the list of cells again (a cell made without opening it: Add a cell… in the Workspace, batch 30 e6). */
  refreshDesigns(): Promise<void>;
  project?: Project;
  /** The project with every change that has arrived by now, also those the page hasn't drawn yet: for work that waited for an answer. */
  latest(): Promise<Project | undefined>;
  /** The cell `project` is (batch 41 z1): `designId` changes as soon as another is asked for, the project when it has loaded. */
  projectId?: string;
  /** The cell asked for is in the knowledge base and has no schematic, such as a mechanical part: where it is (batch 51 item 3). */
  noSchematic?: KbCellInfo | undefined;
  /** KiCad source text of the sheets loaded so far: all of them on this device, on demand from a server (D0197). */
  sources: Map<string, string>;
  /** One sheet's KiCad source text, fetched from the session the first time (undefined: the design has none). */
  loadSource(file: string): Promise<string | undefined>;
  presence: Presence[];
  /** Who is on this cell, this person included; empty while nobody else is (D0524). */
  people: PersonHere[];
  activity: ActivityItem[];
  status: string;
  /**
   * Offline because a Qixi server answered but its session turned this device away (it only accepts
   * the computer it runs on, packages/server/src/index.ts): e.g. a phone on the LAN. The page says how
   * to connect instead of showing previews of the server's designs (D0076).
   */
  refused: boolean;
  /** Offline because the server said no to this window, though this browser is signed in: its reason (too many windows, Qixi Q0059). */
  refusedWhy?: string | undefined;
  /** Offline (e.g. the phone app): view KiCad files from the device, imported in the browser (D0045). */
  openLocal(files: File[]): void;
  /** Offline: a new design made in the page (e.g. drawn from a netlist), run by these commands and kept on the device (D0051, D0054). */
  openProject(name: string, project: Project, commands: CommandCall[]): void;
}

/**
 * The page's cell has loaded: its state is the one asked for (batch 41 z1). Side panels (Items, Files, the cell's
 * table, simulation files) wait for it before their first call on an open or a switch, so the cell's own state isn't
 * queued behind them on the server, and calls that answer for the connection's cell don't get the one it left.
 */
export { cellLoaded, noCellOpen } from "./cell-loaded.ts";

/** The root of a set of .kicad_sch files: the one no other file uses as a sub-sheet. */
export function rootOf(texts: Map<string, string>): string {
  const names = [...texts.keys()];
  const used = new Set<string>();
  for (const t of texts.values()) for (const m of t.matchAll(/\(property "Sheetfile" "([^"]+)"/g)) used.add(m[1]!.split("/").pop()!);
  return names.find((n) => !used.has(n)) ?? names[0]!;
}

/**
 * `scoped`: a window's own connection (batch 25 L7, D0456): a dock window on another cell than the page's front one
 * opens a session connection of its own, so the server keeps its cell apart as it does a browser window's (D0189).
 * It never touches the page's URL, picks no default and never falls back to designs on this device. `enabled`: it
 * connects only once it is needed.
 */
export interface SourceOptions {
  scoped?: boolean;
  enabled?: boolean;
}

export function useDesignSource(initialId: string, opts: SourceOptions = {}): DesignSource {
  const scoped = !!opts.scoped;
  const enabled = opts.enabled ?? true;
  const [mode, setMode] = useState<DesignSource["mode"]>("connecting");
  const [me, setMe] = useState<Actor>();
  const [client, setClient] = useState<SessionClient>();
  const [designs, setDesigns] = useState<DesignEntry[]>([]);
  /** The design this page wants shown (from its URL, its own choice, or the session switching). */
  const wanted = useRef<string | undefined>(initialId || undefined);
  /** An old link opened this cell only by its folder's name: said, since it may not be the one that was meant. */
  const guessed = useRef<{ id: string; text: string }>(undefined);
  /** The cell this page is on has another id (Qixi Q0084): the same cell goes on, nothing is opened again. */
  const renamed = (c: SessionClient, from: string, to: string, guess?: boolean) => {
    if (from === to) return;
    cellRenamed(from, to, guess);
    guessed.current = guess ? { id: to, text: `"${from}" is an old name: opened ${to}, whose folder is called that` } : undefined;
    if (guessed.current && projectRef.current) setStatus(guessed.current.text);
    if (wanted.current === from) wanted.current = to;
    if (c.hello.designId === from) c.hello.designId = to;
    if (asked.current.designId === from) asked.current = { ...asked.current, designId: to };
    if (missed.current === from) missed.current = to;
    if (early.current?.id === from) early.current = { ...early.current, id: to };
    setDesignId((d) => (d === from ? to : d));
    setProjectId((d) => (d === from ? to : d));
  };
  const [designId, setDesignId] = useState(initialId);
  const [project, setProject] = useState<Project>();
  const [projectId, setProjectId] = useState<string>();
  const [sources, setSources] = useState<Map<string, string>>(new Map());
  const [presence, setPresence] = useState<Presence[]>([]);
  const [activity, setActivity] = useState<ActivityItem[]>([]);
  const [status, setStatus] = useState("Connecting…");
  const [refused, setRefused] = useState(false);
  const [refusedWhy, setRefusedWhy] = useState<string>();
  const people = usePeopleHere(mode === "live" ? client : undefined);
  const projectRef = useRef<Project>(undefined);
  projectRef.current = project;
  /**
   * The cell first (batch 41 z1): a page whose URL names a cell opens it the moment it is connected, and asks for its
   * state right behind (one round trip, not two), before the Workspace, chat, ink and the other side panels send
   * theirs. Those are sent from their own effects, which React runs before this hook's, and the server answers in
   * the order it receives: cell.open came 8th of 15 and its state waited ~1 s behind them on a cold open.
   * `early`: that open and state, for the first load to use. `expectOpened`: the "opened" event this open causes, which
   * that load already covers (the session sends it before cell.open's reply; any later one loads again as always). It
   * keeps the name the open was asked by: renamed with the cell, it outlived the open and took the next "opened" for
   * that cell, so the page stayed on the cell before (batch 50).
   */
  const early = useRef<{ id: string; opened: Promise<unknown>; state: Promise<Methods["state.get"]["result"]>; changed?: boolean }>(undefined);
  const expectOpened = useRef<string | undefined>(undefined);

  // Connect to the live session if there is one; otherwise go offline.
  useEffect(() => {
    if (!enabled) return;
    watchTyping(window);
    let cancelled = false;
    let conn: SessionClient | undefined;
    (async () => {
      // A Qixi server answers this; a plain static host (the installed web app, D0045) doesn't, and one that
      // refuses this device answers 403.
      const who = await whoami();
      const name = who?.name ?? "";
      const role = requestedRole();
      const actor: Actor = { kind: "human", id: name || "Guest", ...(role ? { role } : {}) };
      try {
        const proto = location.protocol === "https:" ? "wss" : "ws";
        // With our server there, wait for its socket: on a busy computer (the desktop app starting while a build
        // runs) the handshake took over 3 s, and the page went offline for good. Without one, fall back quickly.
        // A window's own connection says so: the server never takes it for the window the person used last (D0456).
        conn = await connectSession(`${proto}://${location.host}${kbAddress("/rpc")}`, actor, WebSocket, who ? 30_000 : 3000, undefined, scoped ? { scoped: true } : undefined);
        if (cancelled) return conn.close();
        // Signed in: the server says who this is (Q0058).
        const person = conn.hello.access?.person;
        setMe(person ? { ...actor, id: person } : actor);
        const first = !scoped && wanted.current && !wanted.current.startsWith(LOCAL_PREFIX) ? wanted.current : undefined;
        if (first) {
          const c = conn;
          expectOpened.current = first;
          const opened = c.call("cell.open", { id: first }).then(
            (r) => renamed(c, first, r.designId, r.guess), // an old link names it otherwise
            (e: Error) => {
              notOpened(c, first, e);
              // The list wasn't asked for (the open's load asks for it): the person picks another cell from it.
              void c.call("cells.list", {}).then((l) => !cancelled && setDesigns(l), () => undefined);
            },
          ).finally(() => {
            if (expectOpened.current === first) expectOpened.current = undefined;
          });
          early.current = { id: first, opened, state: c.call("state.get", { shareLibSymbols: true }) };
          c.on("txn", () => void (early.current && (early.current.changed = true)));
          // The open effect below sends nothing more for it; the first load (the client effect) takes it from here.
          asked.current = { designId: first, client: c };
          c.hello.designId = first;
        }
        setClient(conn);
        setMode("live");
        // The cell's load reads the list after its state (reload); without one the list is what the page shows first.
        let list: DesignEntry[] = [];
        if (!first) {
          list = await conn.call("cells.list", {});
          setDesigns(list);
          // An empty knowledge base opens no cell, whose load would say it is connected (Q0062).
          if (!list.length) setStatus("");
        }
        // A page whose URL names no design opens the one opened last in the session (each window has its own, D0189).
        let recent = conn.hello.designId ?? conn.hello.recentDesignId;
        // Where people sign in (Q0074): the one this person opened last themselves, else the start, never another's work.
        if (!first && !scoped && amongOthers(conn.hello.access)) {
          if (!recent) {
            const mine = await conn.call("prefs.get", {}).then((p) => p.recent?.zhinu ?? [], () => []);
            recent = mine.find((r) => list.some((d) => d.id === r.id))?.id;
          }
          if (cancelled) return;
        }
        // Nothing to open: connected, and the page says nothing more (with sign-in or without).
        if (!first && !scoped && !recent && !wanted.current) setStatus("");
        if (recent && !wanted.current && !scoped) setDesignId(recent);
      } catch (e) {
        if (cancelled) return;
        // The server answered and said why not (too many windows of this person's, Qixi Q0059).
        const why = conn === undefined && e instanceof SessionError && !/^(Couldn't connect|Connection closed)/.test(e.message) ? e.message : undefined;
        setRefusedWhy(why);
        if (name) stillKept(name);
        // There is a server, or was a moment ago: as a connection that was lost, not a page without one.
        if (!why && (who || justReloaded())) connectionLost();
        if (scoped) return void (setMode("offline"), setStatus(why ? `Not connected: ${why}` : "Not connected"));
        setMe(actor);
        setMode("offline");
        // A Qixi server that lists designs is there, but its session refused us (another machine): don't
        // offer read-only previews of its designs, which look like the real thing (D0076). Only designs kept
        // on this device (D0051) are listed; nothing opens until the person picks one.
        // (Its API answers other machines with { refused: true }; a plain static server has no API.)
        const server = await fetch(kbAddress("/api/designs")).then((r) => r.json()).then((x: { refused?: boolean }) => x?.refused === true, () => false);
        if (cancelled) return;
        setRefused(server);
        setStatus(why ? "" : (server ? "Not connected: this browser isn't signed in to that Qixi" : "Offline: open a design kept on this device, or a KiCad file"));
        setDesigns(await localDesigns());
      }
    })();
    return () => {
      cancelled = true;
      conn?.close();
    };
  }, [enabled]);

  // Live: follow the session (opened designs, changes, presence).
  useEffect(() => {
    if (!client) return;
    // Loads can overlap (the session switches design while one is still loading): only the newest may land,
    // and only for the design this page asked for (or the session announced), never an older one.
    let generation = 0;
    /** The engine runs in this page (no server, D0051). */
    const local = client.hello.connection === "local";
    /** The number of the last change in what is shown (the session counts a cell's changes); undefined while the state is being read. */
    let at: number | undefined;
    const reload = async () => {
      const mine = ++generation;
      at = undefined;
      const stale = () => mine !== generation;
      // Library symbols once, not per sheet (batch-6 B); put back into the sheets here (the same objects).
      // The state asked for with the page's first open (above), if it is this cell's; else (the open was still
      // reading KiCad files when it was answered, or it failed) once more now that the open is done.
      // Changes that came since, before this effect listened, aren't in it: it is asked for again then too.
      const pre = early.current && early.current.id === wanted.current && !early.current.changed ? early.current : undefined;
      early.current = undefined;
      let st = pre ? await pre.state.catch(() => null) : undefined;
      if (pre && (!st || st.designId !== pre.id)) {
        await pre.opened;
        if (stale()) return;
        st = undefined;
      }
      st ??= await client.call("state.get", { shareLibSymbols: true });
      if (!st || stale() || (wanted.current && st.designId !== wanted.current)) return;
      at = st.seq;
      setProject(st.libSymbols ? unshareLibSymbols(st.project, st.libSymbols) : st.project);
      setProjectId(st.designId);
      setDesignId(st.designId);
      const history = await client.call("query.history", {});
      if (stale()) return;
      setActivity(history.flatMap((b) => [{ seq: b.batch, actor: b.actor, summary: b.changes.map((c) => c.text), at: b.to }]).slice(-50));
      // KiCad source text, if the design came from KiCad (designs made in Zhinü have none). From a server it's
      // fetched when a file is opened (loadSource), not here (D0197): vme-wren's is 19.6 MB, held twice.
      const src = new Map<string, string>();
      for (const file of local ? Object.keys(st.project.sheets) : []) {
        const text = await client.call("source.get", { file }).then((r) => r.text, () => undefined);
        if (text !== undefined) src.set(file, text);
      }
      if (stale()) return;
      setSources(src);
      if (local) return setStatus(`On this device: ${st.project.name} (edits are kept here; Export downloads KiCad files)`);
      // A design may have just been created: keep the list current. Only the newest load may set it: an older
      // one landing after the session switched this window (an agent's design.open) re-ran "Open the chosen
      // design" with the old designId and sent the window back (two-designs.spec after faults.spec, batch 5).
      const list = await client.call("cells.list", {}).catch(() => [] as DesignEntry[]);
      if (stale()) return;
      setDesigns(list);
      // No "Live: <design>" text any more (D0438): the design picker on the left says which design is open. The status
      // slot is for what needs saying (errors, offline, on this device, changes that aren't saved).
      setStatus(st.saveProblem ?? (guessed.current?.id === st.designId ? guessed.current.text : ""));
    };
    const offs = [
      // A cell made or removed without opening it (Add a cell… only adds it to the Workspace, batch 30 e6; an agent, the
      // CLI): the list of cells follows, so its name and Find a cell… know it.
      client.on("kbChanged", (c) => {
        if (c.items.created.length || c.items.removed.length) void client.call("cells.list", {}).then((l) => setDesigns(l), () => undefined);
      }),
      // Its folder is gone: said until its changes are saved again (Qixi Q0084).
      client.on("saveProblem", (e) => {
        if (e.designId === client.hello.designId) setStatus(e.text ?? "");
      }),
      client.on("cellId", (e) => {
        renamed(client, e.from, e.to);
        void client.call("cells.list", {}).then((l) => setDesigns(l), () => undefined);
      }),
      client.on("opened", (e) => {
        // The page's own first open (above): its load is already under way.
        if (expectOpened.current && expectOpened.current === e.designId) return void (expectOpened.current = undefined);
        wanted.current = e.designId; // this window's design changed (here, or an agent working with it switched it): follow
        // This window is on it already: it must not send design.open for it again, which, arriving after a
        // newer switch, would take the window back to this older design.
        client.hello.designId = e.designId;
        void reload();
      }),
      client.on("txn", (t) => {
        // One in between never came: what is shown isn't the cell any more, so the whole state again (batch 50).
        if (!local && at !== undefined && t.seq !== at + 1) return void reload();
        if (at !== undefined) at = t.seq;
        // Apply in order to the latest state (several changes can arrive before React re-renders).
        setProject((p) => {
          if (!p) return p;
          try {
            return applyPatches(p, t.patches);
          } catch {
            // Out of step (e.g. a change for a design this page hasn't loaded yet): load the whole state again.
            void reload();
            return p;
          }
        });
        setActivity((a) => [...a, { seq: t.seq, actor: t.actor, summary: t.summary, at: new Date().toISOString() }].slice(-50));
      }),
      client.on("presence", setPresence),
      client.on("movedAfterYou", (m) => window.dispatchEvent(new CustomEvent("zhinu-toast", { detail: movedText(m) }))),
      // After the answer to the edit itself, whose own line ("R1: Value = 4k7") would take its place.
      client.on("orderFollowed", (m) => void setTimeout(() => window.dispatchEvent(new CustomEvent("zhinu-toast", { detail: m.text })), 300)),
    ];
    if (client.hello.designId) void reload();
    let over = false;
    const unwatch = local ? undefined : watchLine(client);
    if (!local)
      void client.closed.then(() => {
        if (over) return;
        // Tries again, and loads the page again once the server is back. The mode stays "live": an offline page is another
        // one, without the chat and several windows, and what was half typed in them went with them (review 15b).
        connectionLost();
      });
    return () => {
      over = true;
      unwatch?.();
      offs.forEach((off) => off());
    };
  }, [client]);

  // Pick a default design once the list is known (live only: offline opens nothing by itself, D0076).
  useEffect(() => {
    if (scoped || mode !== "live" || !designs.length || designId || amongOthers(client?.hello.access)) return;
    setDesignId(designs.find((d) => d.id.endsWith("ecc83"))?.id ?? designs[0]!.id);
  }, [mode, designs, designId]);

  // Open the chosen design. Only a new choice (or a new connection) opens one: when only the design list or the
  // mode changed, the session may have moved this window meanwhile (an agent's design.open, whose "opened" can
  // arrive between a render and this effect), and sending the old choice again took the window back
  // (two-designs.spec in batch 5's full run: the window went to fixture/buses and straight back to rc_filter).
  const asked = useRef<{ designId?: string; client?: unknown }>({});
  /** The cell that couldn't be opened. Before this, the window kept its error after the cell was back (batch 45). */
  const missed = useRef<string>(undefined);
  const [noSchematic, setNoSchematic] = useState<KbCellInfo>();
  const notOpened = (c: SessionClient, id: string, e: Error) => {
    if (asked.current.designId !== id || asked.current.client !== c) return;
    missed.current = id;
    if (!/^No (design|cell) /.test(e.message)) return setStatus(`Error: ${e.message}`);
    // No schematic by that name: a cell without one is there all the same (batch 51 item 3), and the page opens its 3D.
    void c.call("cell.find", { ref: id }).then((r) => r, () => undefined).then((r) => {
      const cell = r?.cell;
      if (cell) renamed(c, id, cell.id, r.guess);
      const now = cell?.id ?? id;
      if (missed.current !== now || asked.current.designId !== now || asked.current.client !== c) return; // another was asked for meanwhile, or it is back
      setNoSchematic(cell);
      setStatus(cell ? NO_SCHEMATIC : CELL_GONE);
    });
  };
  const ask = (c: SessionClient, id: string) => {
    asked.current = { designId: id, client: c };
    missed.current = undefined;
    setNoSchematic(undefined);
    setStatus(OPENING);
    wanted.current = id;
    c.call("cell.open", { id }).then((r) => {
      renamed(c, id, r.designId, r.guess);
      // An old name for the cell shown already: the session has nothing to say, so no load ends the "Opening…".
      if (r.designId === projectId && asked.current.designId === r.designId) setStatus("");
    }, (e: Error) => notOpened(c, id, e));
    c.hello.designId = id;
  };
  useEffect(() => {
    if (!designId || mode === "connecting") return;
    if (mode === "live" && client) {
      const again = asked.current.designId === designId && asked.current.client === client;
      asked.current = { designId, client };
      // One that wasn't there is tried again once the list has it (added again, or its folder came back).
      const back = missed.current === designId && designs.some((d) => d.id === designId);
      // The same under a name from before (Qixi Q0084): the list has it by its id.
      if (missed.current === designId && !back) void client.call("cell.find", { ref: designId }).then(({ cell, guess }) => cell && missed.current === designId && renamed(client, designId, cell.id, guess), () => undefined);
      if (projectRef.current && client.hello.designId === designId && !back) return;
      if (again && !back) return;
      ask(client, designId);
      return;
    }
    // A design kept on this device: run it here (D0051).
    if (designId.startsWith(LOCAL_PREFIX)) {
      if (client?.hello.designId === designId) return;
      let cancelled = false;
      void openStored(designId.slice(LOCAL_PREFIX.length), me ?? { kind: "human", id: "Guest" }).then((r) => {
        if (cancelled) return;
        if (!r) return setStatus(`Not on this device any more: ${designId.slice(LOCAL_PREFIX.length)}`);
        wanted.current = designId;
        setClient(r.client);
      }, (e: Error) => setStatus(`Error: ${e.message}`));
      return () => {
        cancelled = true;
      };
    }
    // Offline, only designs kept on this device open (D0076); the server's designs need the live session.
  }, [designId, mode, client, designs]);

  useEffect(() => {
    if (designId && !scoped) history.replaceState(history.state, "", `?design=${encodeURIComponent(designId)}${requestedRole() ? `&role=${requestedRole()}` : ""}`);
  }, [designId]);

  return {
    mode, me, client, designs, designId, project, projectId, noSchematic: noSchematic?.id === designId ? noSchematic : undefined, sources, presence, people, activity, status, refused, refusedWhy,
    // Changes nothing: its turn comes after the changes that wait to be drawn.
    latest: () => new Promise((ok) => setProject((p) => (ok(p), p))),
    loadSource: async (file) => {
      const had = sources.get(file);
      if (had !== undefined || !client) return had;
      const text = await client.call("source.get", { file }).then((r) => r.text, () => undefined);
      if (text !== undefined && client.hello.designId === designId) setSources((m) => new Map(m).set(file, text));
      return text;
    },
    open: (id) => {
      // Asked for before the page says it shows it, not in the effect after that: on a busy computer that came so late
      // that an agent, which works where this window is, was still given the cell before.
      if (mode === "live" && client && id && id !== designId && asked.current.designId !== id && !id.startsWith(LOCAL_PREFIX)) ask(client, id);
      setDesignId(id);
    },
    refreshDesigns: async () => {
      if (client && mode === "live") await client.call("cells.list", {}).then((l) => setDesigns(l), () => undefined);
    },
    openProject: (wantName, project, commands) => {
      void (async () => {
        const taken = new Set((await localDesigns()).map((x) => x.id.slice(LOCAL_PREFIX.length)));
        let name = wantName;
        for (let n = 2; taken.has(name); n++) name = `${wantName} (${n})`;
        const id = `${LOCAL_PREFIX}${name}`;
        const client = localSession(name, project, new Map(), me ?? { kind: "human", id: "Guest" });
        await client.call("dispatch", { commands });
        wanted.current = id;
        setDesigns((ds) => [{ id, label: `📱 ${name}` }, ...ds]);
        setDesignId(id);
        setClient(client);
      })().catch((e: Error) => setStatus(`Error: ${e.message}`));
    },
    openLocal: (files) => {
      void (async () => {
        const texts = new Map<string, string>();
        for (const f of files) if (f.name.endsWith(".kicad_sch")) texts.set(f.name, await f.text());
        if (!texts.size) return setStatus("Choose .kicad_sch files (the main sheet and any sub-sheets).");
        try {
          const root = rootOf(texts);
          // Sub-sheets are looked up by file name among the chosen files.
          const project = await importKicadSchematic(root, async (path) => {
            const text = texts.get(path.split("/").pop()!);
            if (text === undefined) throw new Error(`Also choose ${path} (a sub-sheet of ${root})`);
            return text;
          });
          // Kept on this device and editable here (D0051).
          const taken = new Set((await localDesigns()).map((x) => x.id.slice(LOCAL_PREFIX.length)));
          const base = root.replace(/\.kicad_sch$/, "");
          let name = base;
          for (let n = 2; taken.has(name); n++) name = `${base} (${n})`;
          const id = `${LOCAL_PREFIX}${name}`;
          wanted.current = id;
          setDesigns((ds) => [{ id, label: `📱 ${name}` }, ...ds]);
          setDesignId(id);
          setClient(localSession(name, project, texts, me ?? { kind: "human", id: "Guest" }));
        } catch (e) {
          setStatus(`Error: ${(e as Error).message}`);
        }
      })();
    },
  } as DesignSource;
}
