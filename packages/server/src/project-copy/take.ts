/**
 * Writing a project file's cells here (Qixi Q0063), after a person saw the plan: whole folders moved into place, what
 * they replace moved to the trash first. All of it, or none (swap.ts).
 */
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import {
  type Actor, cellInkText, chatInkFileName, type CopyChoice, type CopyDone, parseCellInk, SIM_META_FILE, simFileRisks,
} from "@zhinu/core";
import { CELL_README, CHAT_DIR, CHAT_INK_DIR, cellReadmeText, readCellReadme } from "@zhinu/kb";
import { appendHistoryFile, cellIdAt, cellIdentity, cellIndex, invalidateCellIndex } from "@zhinu/kb-host";
import { markCameIn } from "../came-in.ts";
import { type ChatMeta, readExchanges, readIndex, writeIndex } from "../chat-folder.ts";
import { whoOf } from "../trash.ts";
import { nameTaken, readProjectDir } from "../workspace.ts";
import { sameName } from "./archive.ts";
import { keepOwn } from "./places.ts";
import { COPIED, free, newChats, type Planned, renameStaged, type Staged, staysInside } from "./plan.ts";
import { lookOf, swapIn } from "./swap.ts";
import { plainWords, type Unpacked } from "./unpack.ts";
import { markText, markVerdicts, mayHoldVerdicts } from "./verdicts.ts";

const readText = (p: string) => (existsSync(p) ? readFileSync(p, "utf8") : undefined);
const SIMS = `views/simulation/${SIM_META_FILE.split("/").pop()!}`;

/**
 * Nobody here approved what came along: the cell is marked (came-in.ts), so its simulations wait for a person here; what
 * was written or approved here of the very same text stays so. Gives the ones that will ask. (Verilog and programs need
 * nothing: those approvals are in this Qixi's own settings, not in the cell.)
 */
function hold(cell: string, before?: string): string[] {
  const view = (c: string) => readProjectDir(join(c, "views/schematic"), { remember: false });
  markCameIn(cell, before === undefined ? undefined : view(before));
  const files = view(cell);
  if (!files) return [];
  // As it is read from now on, also for whatever reads the file itself.
  const { "*": _rest, ...meta } = JSON.parse(files["sims/sims.json"]!) as Record<string, { author?: string; approved?: unknown }>;
  if (Object.keys(meta).length || existsSync(join(cell, SIMS))) {
    mkdirSync(dirname(join(cell, SIMS)), { recursive: true });
    writeFileSync(join(cell, SIMS), `${JSON.stringify(meta, null, 2)}\n`);
  }
  return Object.entries(meta).flatMap(([n, m]) => (m.author === "agent" && !m.approved && simFileRisks(files[`sims/${n}.cir`] ?? "").length ? [plainWords(`${n}.cir`)] : []));
}

/** The name the cell lists show is the schematic's own (its first line): with the old one, two rows would read the same. */
function renameSchematic(file: string, name: string): void {
  const text = readText(file);
  if (!text) return;
  const end = text.indexOf("\n"), line = end < 0 ? text : text.slice(0, end);
  try {
    writeFileSync(file, `${JSON.stringify({ ...(JSON.parse(line) as object), name })}${end < 0 ? "" : text.slice(end)}`);
  } catch {
    /* no header to read: opening it says so */
  }
}

export interface TakeHost {
  kb: string;
  actor: Actor;
  /** Whose hand it was in, as the history says it. */
  by: string;
  at: string;
  /** A copy inside one server: of what, in words ("cards, from Shared"). */
  copyOf?: string;
  /** Save what is open. */
  flush(): void;
  /** Put open cells in these folders away (saved); what it gives opens them again from disk. */
  putAway(dirs: string[]): () => void;
}

export async function takeProject(host: TakeHost, un: Unpacked, p: Planned, asked: Record<string, CopyChoice>): Promise<CopyDone> {
  const { kb, at } = host;
  const known = new Map(p.staged.map((s) => [s.item.key, s]));
  for (const [key, c] of Object.entries(asked)) {
    const s = known.get(key);
    if (!s) throw new Error(`Nothing called ${plainWords(key)} is in this file`);
    if (!s.item.choices.includes(c)) throw new Error(`${s.item.title}: ${s.item.choices.length ? `choose one of ${s.item.choices.join(", ")}` : s.item.state === "same" ? "it is the same here, so there is nothing to choose" : (s.item.note ?? "it can't be taken in")}`);
  }
  const choiceOf = (s: Staged) => (Object.hasOwn(asked, s.item.key) ? asked[s.item.key] : s.item.choices[0]);
  const writes = (c: CopyChoice | undefined) => c === "add" || c === "theirs" || c === "both";
  if (host.actor.kind === "agent") {
    const s = p.staged.find((x) => ["theirs", "both"].includes(choiceOf(x) ?? "") || (x.item.kind === "chats" && writes(choiceOf(x))));
    if (s) throw new Error(`${s.item.title}: replacing it, or taking in chats or a second copy, is your person's choice: they open the file in Qixi (Add a cell, From another Qixi)`);
  }

  // Everything is made ready in the file's own folder; the knowledge base is touched only after that.
  const notes: string[] = [], jobs: { s: Staged; choice: CopyChoice; from: string; to: string; id?: string }[] = [];
  const used = new Set<string>();
  const taken = (n: string) => nameTaken(kb, n) || used.has(sameName(n)) || cellIndex(un.kb).some((c) => sameName(c.folder) === sameName(n));
  const finalKey = new Map<string, { key: string }>();
  for (const s of p.staged) {
    const choice = choiceOf(s);
    if (!s.cell || !choice || !writes(choice)) continue;
    let from = s.from, cellId = s.cell.id, to = choice === "theirs" ? s.here! : s.item.path;
    const abs = () => join(un.kb, from);
    if (s.item.kind === "cell") {
      if (choice === "both") {
        const folder = free(`${s.cell.folder}-2`, taken), ids = new Set([...cellIndex(kb), ...cellIndex(un.kb)].map((c) => c.id));
        const id = free(`${s.cell.id}-2`, (n) => ids.has(n));
        cellId = id;
        to = `projects/${p.folder}/${folder}`;
        await renameStaged(un.kb, from, to);
        from = to;
        const r = readCellReadme(readText(join(abs(), CELL_README)) ?? "");
        const title = `${s.item.title} (from ${un.manifest.sentBy})`;
        writeFileSync(join(abs(), CELL_README), cellReadmeText({ ...(r?.meta ?? { kind: "cell", schemaVersion: 3 }), id, title }, r?.body ?? ""));
        renameSchematic(join(abs(), "views/schematic/schematic.jsonl"), folder);
        notes.push(`${s.item.title} came in beside yours, as ${folder}. Cells that use ${s.item.title} go on using yours`);
      } else if (choice === "add" && from !== to) {
        await renameStaged(un.kb, from, to);
        from = to;
      }
      used.add(sameName(to.split("/").pop()!));
      finalKey.set(s.item.key, { key: to.split("/").slice(1).join("/") });
      const held = hold(abs(), choice === "theirs" ? join(kb, s.here!) : undefined);
      if (held.length) notes.push(`${s.item.title}: ${held.join(", ")} runs only after you approve it (it has lines that reach outside the simulation)`);
    } else hold(abs(), choice === "theirs" ? join(kb, s.here!) : undefined);
    if (choice === "theirs") keepOwn(abs(), join(kb, s.here!));
    await markVerdicts(abs(), un.manifest.sentBy, choice === "theirs" ? join(kb, s.here!) : undefined);
    appendHistoryFile(join(abs(), "history"), {
      by: host.actor, why: host.copyOf ? `A copy of ${host.copyOf}` : `Taken in from a project file made by ${un.manifest.sentBy}`,
      [COPIED]: { from: un.manifest.sentBy, sentAt: un.manifest.sentAt, project: un.manifest.project.title, takenBy: host.by, choice, ...(host.copyOf ? { copyOf: host.copyOf } : {}) },
    }, at);
    jobs.push({ s, choice, from, to, id: cellId });
  }
  for (const s of p.staged) if (s.item.kind === "technology" && writes(choiceOf(s))) jobs.push({ s, choice: choiceOf(s)!, from: s.from, to: s.item.path });
  for (const j of jobs) if (j.s.item.kind === "technology") await markVerdicts(join(un.kb, j.from), un.manifest.sentBy, j.choice === "theirs" ? join(kb, j.s.here!) : undefined);
  const markFile = (f: string) => {
    if (!mayHoldVerdicts(f)) return;
    const t = readFileSync(join(un.kb, f), "utf8"), here = readText(join(kb, f)), next = markText(f, t, un.manifest.sentBy, here);
    if (next !== t) writeFileSync(join(un.kb, f), next);
  };
  const project = known.get("project"), projectChoice = project && choiceOf(project);
  for (const j of jobs) staysInside(kb, j.to);

  const replaced = jobs.filter((j) => j.choice === "theirs").map((j) => j.s.here!);
  // Of the project's own files only those that differ are replaced.
  const loose = project && writes(projectChoice) ? project.files!.filter((f) => existsSync(join(un.kb, f)) && readText(join(kb, f)) !== readText(join(un.kb, f))) : [];
  for (const f of loose) markFile(f);
  const looseOld = loose.filter((f) => existsSync(join(kb, f)));
  for (const f of loose) staysInside(kb, f);
  const puts = [...loose.map((f) => ({ from: join(un.kb, f), to: f })), ...jobs.map((j) => ({ from: join(un.kb, j.from), to: j.to }))];
  // What stands beside a library's parts: added when missing, never replaced.
  for (const x of p.staged) if (x.item.kind === "library" && !x.cell && writes(choiceOf(x))) {
    for (const f of x.files!) (staysInside(kb, f), markFile(f));
    puts.push(...x.files!.map((f) => ({ from: join(un.kb, f), to: f })));
  }
  onlyWhatWasSaid(p, puts);

  // From here on nothing waits, so nobody can save anything between the last look and the move.
  host.flush();
  invalidateCellIndex(kb);
  const changed = jobs.find((j) => j.choice === "theirs" && lookOf(join(kb, j.s.here!)) !== j.s.look)?.s.item.title ?? (looseOld.some((f) => lookOf(join(kb, f)) !== project!.looks!.get(f)) ? project!.item.title : undefined);
  if (changed !== undefined) throw new Error(`Not taken in: ${changed} was changed here while Qixi was working on it. Nothing was changed. Look at the file again`);
  const now = cellIndex(kb), cells = jobs.filter((j) => j.s.item.kind === "cell" && j.choice !== "theirs");
  const double = cells.find((j) => nameTaken(kb, j.to.split("/").pop()!) || now.some((c) => c.id === j.id));
  if (double) throw new Error(`Not taken in: ${double.s.item.title} appeared here while Qixi was working. Nothing was changed. Look at the file again`);

  const reopen = host.putAway(replaced);
  let trash: string | undefined, chatsIn = false;
  try {
    trash = swapIn(kb, puts, [...replaced, ...looseOld], { who: whoOf(host.actor), at, why: `Replaced by a project file made by ${un.manifest.sentBy}` })?.id;
    invalidateCellIndex(kb);
    const chats = known.get("chats");
    if (chats && writes(choiceOf(chats)))
      try {
        takeChats(kb, un.kb, p, finalKey, notes);
        chatsIn = true;
      } catch (e) {
        notes.push(`The cells are in, but not all chats and drawings: ${(e as Error).message}`);
      }
  } catch (e) {
    throw new Error(`Not taken in: ${(e as Error).message}`);
  } finally {
    invalidateCellIndex(kb);
    reopen();
  }
  const chats = known.get("chats");
  const done = jobs.map((j) => ({
    key: j.s.item.key, title: j.s.item.kind === "cell" ? cellIdentity(kb, j.to).title : j.s.item.title, path: j.to, choice: j.choice,
    ...(j.s.item.kind === "cell" && existsSync(join(kb, j.to, "views/schematic")) ? { design: cellIdAt(kb, j.to) ?? j.to } : {}),
  }));
  for (const x of p.staged) if (x.item.kind === "library" && !x.cell && writes(choiceOf(x))) done.push({ key: x.item.key, title: x.item.title, path: x.item.path, choice: "add" });
  if (project && loose.length) done.unshift({ key: "project", title: project.item.title, path: project.item.path, choice: projectChoice! });
  if (chats && chatsIn) done.push({ key: "chats", title: chats.item.title, path: CHAT_DIR, choice: "add" });
  return { project: { title: p.plan.project.title, folder: p.folder }, written: done, kept: p.staged.filter((s) => !done.some((d) => d.key === s.item.key)).map((s) => s.item.key), ...(trash ? { trash } : {}), notes };
}

/** Only what the plan named, by the very places it showed the person; anything else and nothing is written. */
function onlyWhatWasSaid(p: Planned, puts: readonly { to: string }[]): void {
  const said = new Set(p.staged.flatMap((s) => [...(s.files ?? []), ...(s.cell || s.item.kind === "technology" ? [s.item.path] : []), ...(s.item.otherName ? [`projects/${p.folder}/${s.item.otherName}`] : [])]));
  const other = puts.find((x) => !said.has(x.to));
  if (other) throw new Error(`Not taken in: it would write ${other.to}, which wasn't shown to you. Nothing was changed. Look at the file again`);
}

/** The file's chats that aren't here (all, or none when one fails), and the drawings on the cells it brought. Nothing here is replaced. */
function takeChats(kb: string, from: string, p: Planned, finalKey: Map<string, { key: string }>, notes: string[]): void {
  staysInside(kb, CHAT_DIR);
  const source = join(from, CHAT_DIR), target = join(kb, CHAT_DIR);
  const added: string[] = [];
  const add = (rel: string) => {
    const src = join(source, rel), to = join(target, rel);
    if (!existsSync(src) || existsSync(to)) return false;
    staysInside(kb, `${CHAT_DIR}/${rel}`);
    mkdirSync(dirname(to), { recursive: true });
    added.push(to);
    cpSync(src, to, { errorOnExist: true, force: false });
    return true;
  };
  const ids = newChats(kb, from), theirs = ids.length ? readIndex(source).chats : [], entries: ChatMeta[] = [];
  try {
    for (const id of ids) {
      const c = theirs.find((x) => x.id === id)!, file = `chats/${id}.jsonl`;
      if (!add(file)) continue;
      // Its pictures: only names below the chat folder that came along (the file's own names were checked when it was opened).
      for (const x of readExchanges(join(source, file))) for (const a of x.attachments ?? []) if (typeof a.image === "string" && /^[^/\\.][^\\]*$/.test(a.image) && !a.image.split("/").includes("..") && !/^(index\.json|chats\/|ink\/|trash\/)/i.test(a.image)) add(a.image);
      entries.push({
        id, title: plainWords(c.title, 80) || "Chat", titleBy: c.titleBy === "person" || c.titleBy === "agent" ? c.titleBy : "question", created: plainWords(c.created, 40), last: plainWords(c.last, 40), model: plainWords(c.model, 100), by: plainWords(c.by, 100),
        exchanges: Number(c.exchanges) || 0, file, ...(c.app ? { app: plainWords(c.app, 20) } : {}),
        ...(Array.isArray(c.cells) ? { cells: c.cells.slice(0, 200).map((x) => ({ ...(x.id ? { id: plainWords(x.id) } : {}), name: plainWords(x.name), ...(x.folder ? { folder: plainWords(x.folder) } : {}) })) } : {}),
      });
    }
    if (entries.length) {
      const idx = readIndex(target);
      writeIndex(target, { ...idx, chats: [...idx.chats, ...entries] });
    }
  } catch (e) {
    // A chat's file that no list names would be skipped the next time too.
    for (const f of added) rmSync(f, { force: true });
    throw e;
  }
  const inkDir = join(from, CHAT_INK_DIR);
  if (!existsSync(inkDir)) return;
  let kept = 0;
  const mine = new Set(existsSync(join(kb, CHAT_INK_DIR)) ? readdirSync(join(kb, CHAT_INK_DIR)).filter((n) => n.endsWith(".json")).flatMap((n) => {
    const f = parseCellInk(readFileSync(join(kb, CHAT_INK_DIR, n), "utf8"));
    return f ? [`${String(f.item)}|${f.space}`] : [];
  }) : []);
  for (const n of readdirSync(inkDir).filter((x) => x.endsWith(".json"))) {
    const f = parseCellInk(readFileSync(join(inkDir, n), "utf8"));
    const s = f && p.staged.find((x) => x.item.kind === "cell" && x.cell && f.item === x.from.split("/").slice(1).join("/"));
    const cell = s && (finalKey.get(s.item.key)?.key ?? (s.here ? s.here.split("/").slice(1).join("/") : undefined));
    if (!f || !cell) continue;
    if (mine.has(`${cell}|${f.space}`)) {
      kept++;
      continue;
    }
    const to = join(kb, CHAT_INK_DIR, chatInkFileName(cell, f.space));
    if (existsSync(to)) continue;
    mkdirSync(dirname(to), { recursive: true });
    writeFileSync(to, cellInkText(f.space, f.overlays, cell), { flag: "wx" });
  }
  if (kept) notes.push(`${kept} drawing${kept === 1 ? "" : "s"} here ${kept === 1 ? "was" : "were"} kept: the file has another for the same place`);
}
