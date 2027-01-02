/**
 * The session's delete commands (batch 14 item 10, D0327): `files.delete`, `files.trash`, `files.restore`,
 * `files.decideDelete` and `layout.remove`. One command API (D0004): the explorer's Delete, the board's
 * Remove board and the agents' tools all call these.
 *
 * Before anything moves, the link report: what links to or mentions what goes (the knowledge base index,
 * D0108/D0109), units built from a design that goes (D0115; warns, D0108's warn-vs-block is Ben's to decide),
 * owned kinds (D0111) and designs open now. Afterwards the index is rebuilt, so `kb check` shows the links
 * that broke, and every window hears `deleted` (and `kbChanged`).
 */
import { existsSync, lstatSync, readdirSync, realpathSync } from "node:fs";
import { dirname, join, relative, sep } from "node:path";
import { deleteNeedsName, TRASH_DAYS } from "@zhinu/core";
import type { Actor, TrashWho, DeleteLink, DeleteProposal, DeleteReport, DeleteResult, Methods, TrashEntry } from "@zhinu/core";
import { incoming, matchesHome, own, rulesFor } from "@zhinu/kb";
import { cellIdNow, isInside, type OpenedKb, unitHomes } from "@zhinu/kb-host";
import { loadUnits } from "@zhinu/kb-zhinu";
import { getProposal, inside, isDerived, listProposals, listTrash, moveToTrash, refusal, relPath, reportText, restoreTrash, saveProposal, whoOf, writeProposal } from "./trash.ts";
import { placeOf } from "./workspace.ts";
import { boardDirOf, layoutDirOf } from "./cell-views.ts";

export interface DeleteHost {
  workspace(): string | undefined;
  /** The open design: its id and folder (absolute), if it has one. */
  design(): { id: string; dir?: string } | undefined;
  /** Every design open on the server, with its folder (absolute). */
  openDesigns(): { id: string; dir: string }[];
  /** Save open designs (so the report and the trash see what's current). */
  flush(): void;
  /** The knowledge base, re-indexed from disk; undefined when the workspace isn't one. */
  kb(): Promise<OpenedKb | undefined>;
  /** Close a design without saving it (its folder just went to the trash). */
  close(designId: string): void;
  /** Drop what the layout editor holds for a design (its board went or came back). */
  forgetBoard(designId: string): void;
  /** Remove the open design's board in the layout editor (one undo step); `moveFiles` puts its folders in the trash. */
  removeBoard(actor: Actor, moveFiles: () => TrashEntry | undefined): { text: string };
  /** Agents' edits applied directly (their person's preference), else proposals (D0041). */
  direct(actor: Actor): boolean;
  /** Tell every window. */
  changed(e: { paths: string[]; designs: string[]; restored: boolean; by: string }): void;
  proposalsChanged(pending: number): void;
  now(): string;
  /** What is in the trash is erased after TRASH_DAYS (Qixi Q0590). */
  erases?(): boolean;
}

/** Is `path` (followed through links) inside `base` (followed too)? */
export function realInside(base: string, path: string): boolean {
  try {
    const b = realpathSync(base).replace(/[\\/]$/, "");
    const r = realpathSync(path);
    return isInside(r, b, { orSame: true });
  } catch {
    return false;
  }
}

/**
 * Files, bytes and cells under a path (f10). A cell is a folder holding `views/` or `cell.json` (Qixi Q0008).
 * Symbolic links are counted, not followed. Stops counting at 200 000 files.
 */
function countTree(full: string, c: { files: number; bytes: number; cells: number }): void {
  let st;
  try {
    st = lstatSync(full);
  } catch {
    return;
  }
  if (!st.isDirectory()) {
    c.files++;
    c.bytes += st.size;
    return;
  }
  let names: string[];
  try {
    names = readdirSync(full);
  } catch {
    return;
  }
  if (names.includes("views") || names.includes("cell.json")) c.cells++;
  for (const n of names) {
    if (c.files > 200_000) return;
    countTree(join(full, n), c);
  }
}

type DeleteMethod = "files.delete" | "files.trash" | "files.restore" | "files.decideDelete" | "layout.remove";
type Handlers = { [M in DeleteMethod]: (params: Methods[M]["params"], client: { actor: Actor }) => Promise<Methods[M]["result"]> | Methods[M]["result"] };

const slash = (p: string) => p.split(sep).join("/");
/** Only the who-fields (a proposal carries them among its own). */
const pickWho = (w: TrashWho): TrashWho => ({ by: w.by, origin: w.origin, ...(w.agent ? { agent: w.agent } : {}), ...(w.provider ? { provider: w.provider } : {}), ...(w.onBehalfOf ? { onBehalfOf: w.onBehalfOf } : {}) });

export function deleteHandlers(host: DeleteHost): Handlers {
  const ws = () => {
    const w = host.workspace();
    if (!w) throw new Error("Deleting needs a knowledge base (the trash lives in it); this server has none");
    return w;
  };
  /** Paths as the workspace knows them, checked. */
  const resolvePaths = (paths: string[], root: "kb" | "workspace" | "design" = "kb"): string[] => {
    const w = ws();
    if (!paths.length) throw new Error("Nothing to delete: give one or more paths");
    const out: string[] = [];
    for (const p of paths) {
      let rel: string | undefined;
      if (root === "design") {
        const dir = host.design()?.dir;
        if (!dir) throw new Error("The open cell has no folder yet");
        const inDesign = relPath(p);
        rel = inDesign === undefined ? undefined : relPath(slash(relative(w, placeOf(dir, inDesign))));
      } else rel = relPath(p);
      if (rel === undefined) throw new Error(`Not allowed: ${p} is outside the knowledge base`);
      const why = refusal(rel);
      if (why) throw new Error(why);
      if (!existsSync(join(w, rel))) throw new Error(`No file or folder ${rel}`);
      // What moves must live in the knowledge base (batch 31 review of Q0017): through a link, `link/sub` is outside it.
      // A link itself can go (the link moves, not what it points at).
      if (!realInside(w, dirname(join(w, rel)))) throw new Error(`Not allowed: ${rel} is reached through a link to outside the knowledge base`);
      if (!out.some((o) => inside(rel!, o))) out.push(rel);
    }
    // A folder and something in it: the folder covers it.
    return out.filter((p) => !out.some((o) => o !== p && inside(p, o)));
  };

  const report = async (paths: string[]): Promise<DeleteReport> => {
    const w = ws();
    host.flush();
    const gone = (path: string) => paths.some((p) => inside(path, p));
    const links: DeleteLink[] = [];
    const owned: DeleteReport["owned"] = [];
    let mode: DeleteReport["mode"] = "warn";
    const kb = await host.kb();
    if (kb) {
      const index = kb.index;
      mode = index.ownership?.mode ?? "warn";
      const seen = new Set<string>();
      for (const n of Object.values(index.nodes)) {
        if (!gone(n.path)) continue;
        if (!n.pointer) {
          for (const rule of rulesFor(index.ownership, n.kind)) {
            if (matchesHome(n.path, rule)) {
              owned.push({ path: n.path, kind: n.kind, ...(rule.owner ? { owner: rule.owner } : {}) });
              break;
            }
          }
        }
        for (const e of incoming(index, n.id)) {
          if (e.via !== "link" && e.via !== "mention") continue;
          const from = own(index.nodes, e.from);
          if (!from || gone(from.path)) continue;
          const k = `${from.path}|${e.via}|${n.path}`;
          if (seen.has(k)) continue;
          seen.add(k);
          links.push({ from: from.sidecar ?? from.path, ...(from.title ? { title: from.title } : {}), via: e.via, rel: e.rel, to: n.path });
        }
      }
    }
    // Units built from a design that goes (D0115). Since Qixi Q0008 a cell's units live in its folder and go to the
    // trash with it: they are still named, so the person knows physical things' records go too.
    const units: string[] = [];
    try {
      for (const r of loadUnits(w).records.values()) {
        if (r.item && paths.some((p) => inside(r.item!, p))) units.push(r.serial);
      }
    } catch {
      /* no readable units: nothing to warn about */
    }
    try {
      for (const [serial, home] of unitHomes(w)) if (!units.includes(serial) && paths.some((p) => inside(home, p))) units.push(serial);
    } catch {
      /* none */
    }
    const open = host.openDesigns().filter((d) => paths.some((p) => inside(slash(relative(w, d.dir)), p))).map((d) => d.id);
    // What goes, counted (batch 31 f10, Q0017): "projects/divider: 1 cell, 14 files, 2.7 MB"; a big delete asks for its name.
    const counts = { files: 0, bytes: 0, cells: 0 };
    for (const p of paths) countTree(join(w, p), counts);
    const r: Omit<DeleteReport, "text"> = { paths, derived: paths.every(isDerived), links: links.sort((a, b) => a.from.localeCompare(b.from)), units, owned, mode, open, ...counts, needsName: deleteNeedsName(counts) };
    return { ...r, text: reportText({ ...r, text: "" }) };
  };

  /** After files went (or came back): designs close, boards are forgotten, the index rebuilt, windows told. */
  /** `keepBoard`: the layout editor made this change itself (a board removal: its undo step stays). */
  // The cell's board folders: outside the design folder in v6 (`<cell>/views/layout`, Qixi Q0008), inside it before.
  const boardOf = (dir: string) => [layoutDirOf(dir), boardDirOf(dir)].map((f) => slash(relative(ws(), f)));
  const after = async (paths: string[], restored: boolean, by: string, keepBoard = false, open = host.openDesigns()) => {
    const w = ws();
    const designs: string[] = [];
    for (const d of open) {
      const dir = slash(relative(w, d.dir));
      if (paths.some((p) => inside(dir, p))) {
        designs.push(d.id);
        if (!restored) host.close(d.id);
      } else if (!keepBoard && paths.some((p) => inside(p, dir) || boardOf(d.dir).some((b) => inside(p, b) || inside(b, p)))) host.forgetBoard(d.id);
    }
    await host.kb(); // the index follows (kb check shows the links that broke)
    host.changed({ paths, designs, restored, by });
  };

  const trash = async (paths: string[], actor: Actor, why: string | undefined, rep: DeleteReport, extra: Partial<Pick<TrashEntry, "board" | "proposal" | "decidedBy">> = {}, who = whoOf(actor)) => {
    const open = host.openDesigns(); // before: a design whose folder went isn't found by its folder any more
    const entry = moveToTrash(ws(), paths, { who: pickWho(who), at: host.now(), ...(why ? { why } : {}), report: rep, ...extra });
    await after(paths, false, who.by, false, open);
    return entry;
  };

  const propose = (paths: string[], actor: Actor, why: string | undefined, rep: DeleteReport, board?: string): DeleteProposal => {
    const p = writeProposal(ws(), { ...whoOf(actor), paths, at: host.now(), ...(why ? { why } : {}), report: rep, ...(board ? { board } : {}) });
    host.proposalsChanged(listProposals(ws()).length);
    return p;
  };

  const handlers: Handlers = {
    "files.delete": async ({ paths, root, why, confirm, name }, { actor }) => {
      const all = resolvePaths(paths, root);
      const derived = all.filter(isDerived), records = all.filter((p) => !isDerived(p));
      // A big delete of records (more than one cell or 50 files, batch 31 f10) is never an agent's to do directly: it is
      // a proposal its person keeps or drops, whatever the agent-edit preference (batch 31 review of Q0017).
      const bigOne = (p: string) => {
        const c = { files: 0, bytes: 0, cells: 0 };
        countTree(join(ws(), p), c);
        return deleteNeedsName(c);
      };
      const bigs = records.filter(bigOne);
      const big = bigs.length > 0;
      const agent = actor.kind === "agent" && (big || !host.direct(actor));
      if (!records.length) {
        const rep = await report(all);
        return { status: "trashed", trash: await trash(all, actor, why, rep), report: rep } satisfies DeleteResult;
      }
      if (agent) {
        // Derived files go now; the record waits for its person (D0041).
        const dRep = derived.length ? await report(derived) : undefined;
        const t = dRep ? await trash(derived, actor, why, dRep) : undefined;
        const rep = await report(records);
        return { status: "proposed", proposal: propose(records, actor, why, rep), report: rep, ...(t ? { trash: t } : {}) } satisfies DeleteResult;
      }
      const rep = await report(all);
      if (!confirm) return { status: "confirm", report: rep } satisfies DeleteResult;
      // The typed name (f10) is checked here too, not only in the dialog: one folder, its own name.
      if (big) {
        if (bigs.length !== 1) throw new Error("Folders that big go one at a time: delete them one by one");
        const own = bigs[0]!.split("/").pop()!;
        if ((name ?? "").trim() !== own) throw new Error(`${bigs[0]} takes ${rep.cells && rep.cells > 1 ? `${rep.cells} cells` : `${rep.files} files`}: give its name (name: "${own}") to delete it`);
      }
      return { status: "trashed", trash: await trash(all, actor, why, rep), report: rep } satisfies DeleteResult;
    },
    "files.trash": ({ all }) => {
      const w = host.workspace();
      if (!w) return { entries: [], proposals: [] };
      return { entries: listTrash(w, !!all), proposals: listProposals(w, !!all), ...(host.erases?.() ? { erasedAfterDays: TRASH_DAYS } : {}) };
    },
    "files.restore": async ({ id }, { actor }) => {
      const who = whoOf(actor);
      const entry = restoreTrash(ws(), id, { who, at: host.now() });
      await after(entry.paths, true, who.by);
      return { entry };
    },
    "files.decideDelete": async ({ id, decision, quote }, { actor }) => {
      if (actor.kind === "agent" && !quote) throw new Error("Only a person keeps or drops a proposed delete; an agent records its person's decision only with their words in quote");
      const w = ws();
      const p = getProposal(w, id);
      if (p.status !== "pending") throw new Error(`Already ${p.status}${p.decision ? ` by ${p.decision.by} at ${p.decision.at}` : ""}`);
      const person = actor.kind === "human" ? actor.id : actor.onBehalfOf ?? actor.model;
      const decided = { by: person, at: host.now(), ...(quote ? { quote } : {}) };
      let t: TrashEntry | undefined;
      if (decision === "accepted") {
        const still = p.paths.filter((x) => existsSync(join(w, x)));
        if (!still.length) throw new Error("Those files are gone already");
        const rep = await report(still);
        // The delete is the agent's (who proposed it); who kept it is recorded beside.
        if (p.board) {
          const open = host.design();
          // Proposed when the cell still had its old name (Qixi Q0084)?
          if (!open || open.id !== cellIdNow(w, p.board)) throw new Error(`Open ${p.board} to keep removing its board`);
          host.removeBoard(actor, () => (t = moveToTrash(w, still, { who: pickWho(p), at: host.now(), ...(p.why ? { why: p.why } : {}), report: rep, board: p.board, proposal: p.id, decidedBy: decided })));
          await after(still, false, p.by, true);
        } else t = await trash(still, actor, p.why, rep, { proposal: p.id, decidedBy: decided }, p);
      }
      const next: DeleteProposal = { ...p, status: decision, decision: { ...decided, ...(t ? { trash: t.id } : {}) } };
      saveProposal(w, next);
      host.proposalsChanged(listProposals(w).length);
      return { proposal: next, ...(t ? { trash: t } : {}) };
    },
    "layout.remove": async ({ why, confirm }, { actor }) => {
      const w = ws();
      const d = host.design();
      if (!d?.dir) throw new Error("Open a cell first");
      // v6 (Qixi Q0008): the board folder is inside the layout view (views/layout/board), so the layout view covers it.
      const found = [layoutDirOf(d.dir!), boardDirOf(d.dir!)].filter(existsSync).map((f) => slash(relative(w, f)));
      const folders = found.filter((f) => !found.some((o) => o !== f && inside(f, o)));
      if (!folders.length) throw new Error("The cell has no layout of its own to remove (a KiCad original's .kicad_pcb is KiCad's: unlink the cell to stop using it)");
      const rep = await report(folders);
      if (actor.kind === "agent" && !host.direct(actor)) {
        const proposal = propose(folders, actor, why, rep, d.id);
        return { status: "proposed", proposal, report: rep, text: `Proposed removing the board of ${d.id} (${folders.join(", ")}); the schematic stays. Waiting for your person to keep or drop it (Files › Trash).` };
      }
      if (actor.kind === "human" && !confirm) return { status: "confirm", report: rep, text: `Remove the board of ${d.id}? ${folders.join(", ")} go to the trash; the schematic stays.\n${rep.text}` };
      let entry: TrashEntry | undefined;
      const who = whoOf(actor);
      const r = host.removeBoard(actor, () => (entry = moveToTrash(w, folders, { who, at: host.now(), ...(why ? { why } : {}), report: rep, board: d.id })));
      await after(folders, false, who.by, true);
      if (!entry) throw new Error("The board's folders weren't moved");
      return { status: "trashed", trash: entry, report: rep, text: `${r.text} Its files are in the trash (${entry.id}); layout.undo brings the board back while the server runs, files.restore after.` };
    },
  };
  return handlers;
}

/** Session methods that change the workspace (D0069). */
export const DELETE_CAPABILITIES = ["files.delete", "files.restore", "files.decideDelete", "layout.remove"];
