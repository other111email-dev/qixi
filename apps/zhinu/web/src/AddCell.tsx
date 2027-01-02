/**
 * Add a cell (batch 26 d9, D0471): the full form for cells you don't have yet, in place of the one-field New cell box
 * (D0039) and the old top-bar menu's New / Import / Open KiCad. Ben, 2026-12-04: "clicking that would open up the thing
 * that we kind of had previously in that dropdown in top bar. but now i want try have it be a full on form"; cells you
 * already have are Find a cell's job ("one being quick tool to search stuff we already have, and second form is more
 * detailed ... option to add or import").
 *
 * Three ways in (chips): New (name, kind, project, start from), Import from another tool (the import wizard, D0054),
 * Open a KiCad file (the wizard reads .kicad_sch; offline, a file from this device). The shell is `@qixi/workbench`'s
 * AddCellForm (group C built it for Niulang first), here as a dialog over the window. Words only, no emoji. Opened from the Workspace's "Add a cell…", Find a cell's
 * Create "<typed>"… (name filled in), the New cell key and the chat.
 */
import { AddCellForm, ChipChoice, FormField } from "@qixi/workbench";
import { alsoWords, amongOthers, type CellThere, cellFolderName, cellFolderOf, newCellPlace, projectForNew, type ProjectInfo } from "@zhinu/core";
import { type KeyboardEvent, useEffect, useMemo, useRef, useState } from "react";
import { type NewCellAsk, useZhinu } from "./context.tsx";
import { useExamples } from "./examples.ts";
import { canOpen, openThere, thereIn } from "./open-there.ts";
import { openTakeProject } from "./project-copy-open.ts";

type Way = NonNullable<NewCellAsk["way"]> | "qixi";
type Kind = "pcb" | "ic" | "package";
const NEW_PROJECT = "__new__";
const OWN_PROJECT = "";
/** The projects are on their way. Not "": picking "(none)" meanwhile has to be a change. */
const LOOKING = "__looking__";

const toast = (text: string) => window.dispatchEvent(new CustomEvent("zhinu-toast", { detail: text }));

export function AddCell() {
  const z = useZhinu();
  const ask = z.newDesignAsk || {};
  const client = z.src.client;
  const live = !!client;
  /** Where people sign in (Q0074): the window in front may show another's work, so what one makes opens. */
  const shared = amongOthers(client?.hello.access);
  const [way, setWay] = useState<Way>(ask.way ?? (live ? "new" : "kicad"));
  const [name, setName] = useState(ask.name ?? "");
  const [kind, setKind] = useState<Kind>("pcb");
  const [projects, setProjects] = useState<ProjectInfo[]>([]);
  const [project, setProject] = useState<string>(live ? LOOKING : OWN_PROJECT);
  /** Settled once: by the list of projects, or by the person. Creating waits for it. */
  const [place] = useState(newCellPlace);
  const placed = project !== LOOKING;
  const pickProject = (p: string) => (place.pick(p), setProject(p), setThere(undefined), setError(undefined));
  const [newProject, setNewProject] = useState("");
  const [icTech, setIcTech] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  /** The cell that has the name already (Q0101): open it, or type another. */
  const [there, setThere] = useState<CellThere>();
  /** Made, and another project has a cell of the name: said before the form closes. */
  const [also, setAlso] = useState<CellThere>();
  const file = useRef<HTMLInputElement>(null);
  const copied = useRef<HTMLInputElement>(null);
  const examples = useExamples();
  const [example, setExample] = useState<string>();
  const picked = examples.list?.find((x) => x.id === example) ?? examples.list?.[0];
  // A modal dialog (review 4): focus inside on every way (the first field, else the primary button), Esc and Tab kept
  // inside, the focus back where it was when the form closes.
  const box = useRef<HTMLDivElement>(null);
  // The opener, taken while rendering: by the time effects run the form has already moved the focus.
  const [before] = useState(() => document.activeElement as HTMLElement | null);
  useEffect(() => {
    return () => {
      if (before && before.isConnected) before.focus();
    };
  }, []);
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const first = el.querySelector<HTMLElement>(".add-cell-fields input:not([disabled]), .add-cell-fields select:not([disabled]), .add-cell-fields textarea") ?? el.querySelector<HTMLElement>("button[type=submit]:not([disabled])");
    (first ?? el).focus();
  }, [way]);
  const keys = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.key === "Escape") return void (e.preventDefault(), e.stopPropagation(), close());
    if (e.key !== "Tab" || !box.current) return;
    const all = [...box.current.querySelectorAll<HTMLElement>("button:not([disabled]), input:not([disabled]):not([type=file]), select:not([disabled]), textarea, [tabindex]:not([tabindex='-1'])")].filter((x) => x.offsetParent !== null);
    if (!all.length) return;
    const i = all.indexOf(document.activeElement as HTMLElement);
    if (e.shiftKey && i <= 0) (e.preventDefault(), all.at(-1)!.focus());
    else if (!e.shiftKey && (i === -1 || i === all.length - 1)) (e.preventDefault(), all[0]!.focus());
  };
  const close = () => z.setNewDesignAsk(false);

  // The knowledge base's projects, the open cell's first; the IC technology an IC cell starts its layout on.
  useEffect(() => {
    if (!client) return;
    let on = true;
    const list = client.call("projects.list", {});
    place.look(list.then((l) => (on && setProjects(l), projectForNew(z.src.designId, l))));
    void place.get().then((p) => on && setProject(p));
    if (z.has("layout")) void client.call("layout.technology.list", {}).then((r) => on && setIcTech(r.technologies.find((t) => t.kind === "ic")?.id), () => undefined);
    return () => void (on = false);
  }, [client]);
  // A cell that stands by itself under projects/ holds no other (Qixi Q0577).
  const folders = useMemo(() => projects.filter((p) => !p.lone), [projects]);

  // A new project's folder is a slug too (its title is what was typed only when the server makes it from the cell).
  const folder = project === NEW_PROJECT ? (newProject.trim() ? cellFolderName(newProject) : "") : project;
  // Where the server saves it (session.ts createDesign, the same slug).
  const where = useMemo(() => `projects/${folder ? `${folder}/` : ""}${cellFolderOf(cellFolderName(name))}/`, [folder, name]);
  const canNew = live && !!name.trim() && !(project === NEW_PROJECT && !newProject.trim());

  const create = async () => {
    if (!client) return;
    setBusy(true);
    setThere(undefined);
    setError(undefined);
    try {
      const at = await place.get(), folder = at === NEW_PROJECT ? cellFolderName(newProject) : at;
      const opens = !!ask.open || shared || (kind === "ic" && !!icTech);
      const r = await client.call("cell.create", { name: name.trim(), ...(folder ? { project: folder } : {}), ...(opens ? {} : { open: false }) });
      if (r.also) setAlso(r.also);
      else close();
      // Onto the Workspace only (batch 30 e6, D0500; Ben, 2026-12-08: "can you decouple what is open in schematic/layout
      // windows with whatever new cell i add to workspace?"): no window changes its cell; a click on its row opens it.
      const mine = z.prefs.workspace?.cells ?? [];
      if (!mine.includes(r.designId)) z.setPrefs({ workspace: { cells: [...mine, r.designId] } });
      // An IC cell: its layout starts blank on the knowledge base's IC technology (the layout add-on). That needs the
      // cell open on the page's connection, which follows the window in front, so this one kind still opens (D0500, For Ben).
      // Asked from a window's own cell pill: it opens in that window (D0488), as before.
      if (opens) window.dispatchEvent(new CustomEvent("zhinu-open-cell-front", { detail: { cell: r.designId } }));
      if (kind === "ic" && icTech) await client.call("cell.open", { id: r.designId }).then(() => client.call("layout.start", { from: "blank", technology: icTech })).catch((e: Error) => toast(`Made ${name.trim()}; its IC layout didn't start: ${e.message}`));
      else if (!opens) {
        void z.src.refreshDesigns();
        if (!r.also) toast(`Made ${name.trim()}: it's in the Workspace. Click it to open it.`);
      }
    } catch (e) {
      setError((e as Error).message);
      setThere(thereIn(e));
      setBusy(false);
    }
  };

  const made = useMemo(() => also && { text: `Made ${name.trim()}. ${alsoWords(also)}.`, open: canOpen(also) ? () => (close(), void openThere(z, also)) : undefined, go: close }, [also]);
  const submit = () => {
    if (way === "new") return void create();
    if (way === "example") {
      if (!picked) return;
      setBusy(true);
      return void examples.add(picked.id).then((failed) => (failed ? (setError(failed), setBusy(false)) : close()));
    }
    // A project's file from another Qixi (Q0063): chosen here, looked at in a window of its own.
    if (way === "qixi") return copied.current?.click();
    // A KiCad file without the server: one from this device, opened here (the form closes once it's chosen).
    if (way === "kicad" && !live) return file.current?.click();
    // Import, and a KiCad file with the server: the import wizard (D0054), which reads .kicad_sch too.
    close();
    z.setInterop("import");
  };

  const ways = [
    { id: "new", label: "New", title: "A new, empty cell" },
    { id: "import", label: "Import from another tool", title: "Altium, OrCAD, PADS, CADSTAR, Allegro, Virtuoso: schematics or netlists" },
    { id: "kicad", label: "Open a KiCad file", title: "A .kicad_sch, read into a cell of its own" },
    ...(examples.list?.length ? [{ id: "example", label: "Example", title: "A finished cell that comes with Qixi, copied into your knowledge base" }] : []),
    // Only an owner takes one in (Q0063).
    ...(live && (z.src.client?.hello.access?.level ?? "owner") === "owner" ? [{ id: "qixi", label: "From another Qixi", title: "A whole project, from the file another Qixi made (.qixi)" }] : []),
  ];
  const note = way === "qixi" ? "Shows what it brings first" : way === "example" ? (picked?.cell ? (shared ? "Already here: opens the one everybody works on" : "Already in your knowledge base: opens it") : "Copied into your knowledge base, and opened") : !live ? "Opens here, in this browser" : ask.open || shared ? "Opens in this window and joins the Workspace" : "Joins the Workspace: click it there to open it";
  return (
    <>
      <div className="help-back add-cell-back" onClick={close}>
      <div ref={box} role="dialog" aria-modal="true" aria-label="Add a cell" tabIndex={-1} className="add-cell-dialog" onKeyDown={keys} onClick={(e) => e.stopPropagation()}>
      <AddCellForm ways={ways} way={way} onWay={(w) => (setWay(w as Way), setThere(undefined), setError(undefined))} note={note}
        submitLabel={way === "new" ? "Create" : way === "example" ? (picked?.cell ? "Open" : "Add and open") : way === "import" ? "Choose files…" : "Choose a file…"}
        canSubmit={way === "new" ? canNew : true} busy={busy} error={error} {...(canOpen(there) ? { openThere: () => (close(), void openThere(z, there)) } : {})} made={made} onSubmit={submit} onCancel={close}>
        {way === "new" && (
          <>
            {!live && <p className="muted">Making cells needs the Qixi server (it keeps the knowledge base). Open a KiCad file works here.</p>}
            <FormField label="Name">
              <input className="field-input" value={name} onChange={(e) => (setName(e.target.value), setThere(undefined), setError(undefined))} placeholder="e.g. Tube preamp" aria-label="Cell name" disabled={busy || !live} />
            </FormField>
            <FormField label="Kind"><ChipChoice<Kind> label="Kind" value={kind} onChange={setKind} options={[
              { id: "pcb", label: "PCB", title: "A schematic and a board" },
              { id: "ic", label: "IC cell", title: icTech ? `A schematic and an IC layout on ${icTech}` : "Needs the layout add-on and an IC technology in the knowledge base", disabled: !icTech },
              { id: "package", label: "Package", title: "A package is a layout holding dies: for now start a PCB cell and ask the chat to make it a package", disabled: true },
            ]} /></FormField>
            <FormField label="Project">
              <select className="field-input" value={project} onChange={(e) => pickProject(e.target.value)} aria-label="Project" disabled={busy || !live}>
                {!placed && <option value={LOOKING}>Looking…</option>}
                {folders.map((p) => <option key={p.folder} value={p.folder}>{p.title}{p.others && p.by ? ` (${p.by}'s)` : ""}</option>)}
                <option value={NEW_PROJECT}>New project…</option>
                <option value={OWN_PROJECT}>(none)</option>
              </select>
            </FormField>
            {project === NEW_PROJECT && (
              <FormField label="New project's name">
                <input className="field-input" value={newProject} onChange={(e) => (setNewProject(e.target.value), setThere(undefined), setError(undefined))} placeholder="e.g. tube-amps" aria-label="New project's name" disabled={busy} />
              </FormField>
            )}
            <FormField label="Start from" hint="Or leave it blank and ask the chat to build it."><ChipChoice<"blank" | "copy" | "sketch"> label="Start from" value="blank" onChange={() => undefined} options={[
              { id: "blank", label: "Blank" },
              { id: "copy", label: "Copy of a cell…", title: "Not built yet: make it blank and ask the chat to copy a cell into it", disabled: true },
              { id: "sketch", label: "A sketch on a whiteboard…", title: "Not built yet: make it blank and ask the chat to build it from a whiteboard", disabled: true },
            ]} /></FormField>
            {placed && name.trim() && <span className="add-cell-path">Saved as {where}</span>}
          </>
        )}
        {way === "example" && picked && (
          <>
            <FormField label="Example"><ChipChoice<string> label="Example" value={picked.id} onChange={setExample} options={(examples.list ?? []).map((x) => ({ id: x.id, label: x.title, title: x.text }))} /></FormField>
            <p className="muted">{picked.text}{picked.kind === "assembly" ? " Opens in 3D." : ""}</p>
          </>
        )}
        {way === "import" && (
          <p className="muted">Altium .SchDoc, OrCAD .DSN, PADS ASCII, or a netlist from any of them, CADSTAR, Allegro or Virtuoso: Choose files… opens the import, which reads them into a new cell.</p>
        )}
        {way === "qixi" && <p className="muted">On the other Qixi, right-click a cell in the Workspace, Copy its project to another Qixi…, and bring the file it makes here. You see what is new and what is different before anything is written.</p>}
        {way === "kicad" && <p className="muted">A .kicad_sch (and its sub-sheets): read into a cell of its own. The KiCad files are never changed.</p>}
      </AddCellForm>
      </div>
      </div>
      <input ref={file} type="file" accept=".kicad_sch" multiple hidden onChange={(e) => e.target.files && (z.src.openLocal([...e.target.files]), close())} aria-label="KiCad files to open here" />
      <input ref={copied} type="file" accept=".qixi" hidden onChange={(e) => e.target.files?.[0] && (openTakeProject(e.target.files[0]), close())} aria-label="Project file from another Qixi" />
    </>
  );
}
