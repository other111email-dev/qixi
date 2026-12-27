/** Niulang's Add a cell form (Niulang 0221): asked for with `askAddCell` (cell-find.tsx), so it isn't on the first screen. */
import { useEffect, useRef, useState } from "react";
import { rectangleSketch, meshSizeWords } from "@niulang/core";
import { alsoWords, newCellPlace, amongOthers, type CellThere, fileThereWords, takenWords } from "@zhinu/core";
import { AddCellForm, ChipChoice, FormField } from "@qixi/workbench";
import { ADD_CELL_EVENT, takeAsked, useKept, type Way } from "./cell-find.tsx";
import { idFor } from "./id-for.ts";
import { openInZhinu } from "./other-app.ts";
import { opensHere } from "./workspace-rows.ts";
import { useExamples } from "./examples.ts";
import { askNewPart } from "./pad-form.tsx";
import { sheetAddonOn } from "./forms.tsx";
import { useNiulang } from "./state.tsx";
import { showPanel } from "./panels.tsx";
import { VIEW_IDS } from "./windows.ts";

type Kind = "part" | "assembly" | "sheet";

/** An STL or OBJ doesn't say its unit (Niulang 0242): its size as numbers, read here, so the form can show both. */
function useMeshSize(file: File | undefined): { asks: boolean; size?: number[]; error?: string } {
  const [r, setR] = useState<{ of: File; size?: number[]; error?: string }>();
  const asks = !!file && /\.(stl|obj)$/i.test(file.name);
  useEffect(() => {
    if (!file || !asks) return;
    let live = true;
    void (async () => {
      const { meshFormatOf, rawBox, readMeshFile } = await import("@qixi/step/mesh");
      const b = rawBox(readMeshFile(new Uint8Array(await file.arrayBuffer()), meshFormatOf(file.name)!));
      if (live) setR({ of: file, size: b.max.map((x, k) => x - b.min[k]!) });
    })().catch((e: unknown) => live && setR({ of: file, error: e instanceof Error ? e.message : String(e) }));
    return () => { live = false; };
  }, [file, asks]);
  return { asks, ...(r && r.of === file ? { ...(r.size ? { size: r.size } : {}), ...(r.error ? { error: r.error } : {}) } : {}) };
}

/** Niulang's Add a cell form (M1 §2's shape with Niulang's ways): under the Workspace tree. */
/** The open cell's project is being looked at. Not "": picking "(a project of its own)" meanwhile has to be a change. */
const LOOKING = "__looking__";

export function AddCellBody() {
  const s = useNiulang();
  const [open, setOpen] = useState(false);
  const [way, setWay] = useState<Way>("new");
  const [kind, setKind] = useState<Kind>("part");
  const [name, setName] = useState("");
  const [project, setProject] = useState<string>("");
  /** Settled once, by the open cell's project or by the person (Qixi Q0101): what is made waits for it. */
  const place = useRef(newCellPlace());
  const [thick, setThick] = useState("1.5");
  const [file, setFile] = useState<File>();
  const mesh = useMeshSize(file);
  const [unit, setUnit] = useState<"mm" | "inch">();
  const [error, setError] = useState<string>();
  /** The cell that has the name already (Qixi Q0101): open it, or type another. */
  const [there, setThere] = useState<CellThere>();
  /** Another project has a cell of the name: said before the form closes, or before a part is drawn. */
  const [also, setAlso] = useState<{ text: string; open: (() => void) | undefined; go(): void }>();
  const [proposed, setProposed] = useState("");
  const [busy, setBusy] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);
  const openProject = s.items.find((i) => i.id === s.selected)?.project?.folder ?? "";
  const kept = useKept();
  const examples = useExamples();
  const [example, setExample] = useState<string>();
  const picked = examples.list?.find((x) => x.id === example) ?? examples.list?.[0];
  // Asked before the form was mounted (the Files window opening): taken when it mounts.
  useEffect(() => {
    const take = () => {
      const asked = takeAsked();
      if (!asked) return;
      setName(asked.name);
      setWay(asked.way);
      setKind("part"); setError(undefined); setFile(undefined); setUnit(undefined);
      // Where people sign in (Q0074), not into another person's project unasked.
      if (amongOthers(s.client.hello.access)) {
        setProject(LOOKING);
        const at = (place.current = newCellPlace());
        at.look(s.client.call("projects.list", {}).then((l) => (l.some((p) => p.folder === openProject && !p.others) ? openProject : undefined)));
        void at.get().then((p) => place.current === at && setProject(p));
      } else {
        place.current = newCellPlace();
        place.current.pick(openProject);
        setProject(openProject);
      }
      setOpen(true);
    };
    take();
    window.addEventListener(ADD_CELL_EVENT, take);
    return () => window.removeEventListener(ADD_CELL_EVENT, take);
  }, [openProject]);
  if (!open) return null;
  const projects = [...new Map(s.items.flatMap((i) => (i.project ? [[i.project.folder, i.project.title] as const] : []))).entries()];
  const close = () => (setOpen(false), setAlso(undefined));
  // A new cell joins the Workspace and opens nothing (batch 30 e6, Niulang 0228): a click on its row opens it.
  const added = (id: string) => kept.add(id);
  const taken = new Set(s.items.map((i) => i.id));
  const openIt = (t: CellThere) => { close(); added(t.cell); const it = s.items.find((i) => i.id === t.cell); if (it && !opensHere(it)) void openInZhinu((m, p) => s.client.call(m as never, p as never) as Promise<unknown>, it, s.setError); else s.open(t.cell); };
  /** Said when another project has one of the name; then on. */
  const then = (t: CellThere | undefined, made: string, go: () => void) => (t ? setAlso({ text: `${made}${alsoWords(t)}.`, open: t.schematic || !t.library ? () => openIt(t) : undefined, go }) : go());
  const named = (n: string) => { setName(n); setThere(undefined); setError(undefined); };
  const submit = async (another = false) => {
    setError(undefined);
    setThere(undefined);
    setBusy(true);
    try {
      if (way === "example") {
        const failed = picked && (await examples.add(picked.id));
        if (failed) throw new Error(failed);
        return void close();
      }
      const project = await place.current.get();
      if (way === "step") {
        if (!file) throw new Error("Choose a file first");
        const data = await new Promise<string>((ok, no) => {
          const r = new FileReader();
          r.onload = () => ok(String(r.result).replace(/^data:[^,]*,/, ""));
          r.onerror = () => no(r.error);
          r.readAsDataURL(file);
        });
        const r = await s.call("step.import", { file: file.name, data, ...(mesh.asks && unit ? { unit } : {}), ...(name.trim() ? { title: name.trim() } : {}), ...(project ? { project } : {}), ...(another ? { another } : name.trim() && name.trim() !== proposed ? { named: true } : {}) });
        await s.loadItems();
        if (r.there) return void (openIt(r.there), s.fail(new Error(fileThereWords(r.there))));
        then(r.also, `Imported ${r.title}. `, close);
        return void added(r.item);
      }
      const title = name.trim();
      if (!title) throw new Error("Give it a name");
      // Asked first, for a part before its sketch is drawn.
      const has = await s.client.call("cell.named", { name: title, ...(project ? { project } : {}), as: kind === "assembly" ? "assembly" : "part" });
      if (has.there) return void (setThere(has.there), setError(takenWords(has.there)));
      const id = idFor(title, taken);
      if (kind === "assembly") {
        const a = await s.call("assembly.create", { title, parts: [], ...(project ? { project } : {}) });
        await s.loadItems();
        then(a.also, `Made ${title}. `, close);
        return void added(a.item.id);
      }
      if (kind === "sheet") {
        // A sheet-metal part starts as a plate (a base flange from a rectangle), then the sheet metal tools add flanges.
        const t = Number(thick);
        if (!(t > 0)) throw new Error("The thickness is a number of mm above 0");
        const made = await s.call("feature.add", { item: id, itemTitle: title, newPart: true, ...(project ? { project } : {}), feature: { feature: "base-flange", title: "Plate", sketch: (({ id: _id, ...r }) => r)(rectangleSketch({ id: "x", title: "Plate", width: 100, height: 60, at: [-50, -30] })) as never, thickness: t } });
        await s.loadItems();
        then(has.also, `Made ${title}. `, close);
        return void added(made.item);
      }
      // A part: Pad a sketch, in the 3D window's feature pane, with the name in it (its first pad makes the part).
      then(has.also, "", () => {
        close();
        s.open("");
        showPanel(VIEW_IDS[s.slot.index] ?? "view");
        requestAnimationFrame(() => askNewPart(title, project || undefined));
      });
    } catch (e) {
      setError((e as Error).message);
      setThere((e as { there?: CellThere }).there);
    } finally {
      setBusy(false);
    }
  };
  const sheetOff = !sheetAddonOn();
  return (
    <AddCellForm
      ways={[{ id: "new", label: "New" }, { id: "step", label: "Import a file" }, ...(examples.list?.length ? [{ id: "example", label: "Example" }] : [])]}
      way={way}
      onWay={(w) => (setWay(w as Way), setError(undefined), setThere(undefined))}
      note={way === "example" ? "Copied into your knowledge base, and opened on a breadboard" : way === "new" && kind === "part" ? "Opens Pad a sketch in the 3D window: its first pad makes the part" : "Joins the Workspace: click it there to open it"}
      submitLabel={way === "example" ? (picked?.cell ? "Open" : "Add and open") : way === "step" ? "Import" : "Create"}
      canSubmit={way === "example" ? !!picked : way === "step" ? !!file && (!mesh.asks || !!unit) && !mesh.error : !!name.trim()}
      busy={busy}
      error={error}
      {...(there && (there.schematic || !there.library) ? { openThere: () => openIt(there) } : {})}
      {...(there?.why === "file" ? { makeAnother: () => void submit(true) } : {})}
      made={also}
      onSubmit={() => void submit()}
      onCancel={close}
    >
      {way === "example" ? picked && (
        <>
          <FormField label="Example"><ChipChoice<string> label="Example" value={picked.id} onChange={setExample} options={(examples.list ?? []).map((x) => ({ id: x.id, label: x.title, title: x.text }))} /></FormField>
          <p className="muted">{picked.text}</p>
        </>
      ) : way === "new" ? (
        <>
          <FormField label="Name"><input className="field-input" value={name} onChange={(e) => named(e.target.value)} placeholder="Hat bracket" aria-label="Name" /></FormField>
          <FormField label="Kind" {...(kind === "sheet" && sheetOff ? { hint: "Sheet metal is an add-on that is off: turn it on in Settings → Add-ons" } : {})}>
            <ChipChoice label="Kind" value={kind} onChange={(v) => setKind(v as Kind)} options={[{ id: "part", label: "Part" }, { id: "assembly", label: "Assembly" }, { id: "sheet", label: "Sheet-metal part" }]} />
          </FormField>
          {kind === "sheet" && (
            <FormField label="Thickness (mm)" hint="It starts as a 100 × 60 mm plate; add flanges and bends with the sheet metal tools.">
              <input className="field-input" value={thick} onChange={(e) => setThick(e.target.value)} aria-label="Thickness (mm)" size={6} />
            </FormField>
          )}
        </>
      ) : (
        <>
          <FormField label="File" hint="STEP, or a mesh: STL, OBJ, 3MF">
            <input ref={fileRef} type="file" accept=".step,.stp,.stl,.obj,.3mf,.STEP,.STP,.STL,.OBJ,.3MF" aria-label="File to import" onChange={(e) => { const f = e.target.files?.[0]; setFile(f); setUnit(undefined); const from = f?.name.replace(/\.(step|stp|stl|obj|3mf)$/i, "") ?? ""; setProposed(from); if (f && !name.trim()) named(from); }} />
          </FormField>
          {mesh.asks && (
            <FormField label="Its numbers are in" hint={mesh.error ?? (mesh.size ? "The file doesn't say its unit: pick the size the part really has" : "Reading its size…")}>
              <ChipChoice label="Unit" value={unit ?? ""} onChange={(v) => setUnit(v as "mm" | "inch")} options={(["mm", "inch"] as const).map((u) => ({ id: u, label: mesh.size ? `${u}: ${meshSizeWords(mesh.size.map((x) => (u === "inch" ? 25.4 * x : x)))}` : u }))} />
            </FormField>
          )}
          <FormField label="Name" hint="Leave it as the file's name, or give it another"><input className="field-input" value={name} onChange={(e) => named(e.target.value)} aria-label="Name" /></FormField>
        </>
      )}
      {way !== "example" && <FormField label="Project">
        <select className="field-input" value={project} onChange={(e) => (place.current.pick(e.target.value), setProject(e.target.value), setThere(undefined), setError(undefined))} aria-label="Project" disabled={busy}>
          {projects.map(([folder, title]) => <option key={folder} value={folder}>{title}</option>)}
          {project === LOOKING && <option value={LOOKING}>Looking…</option>}
          <option value="">(a project of its own)</option>
        </select>
      </FormField>}
      {way === "new" && kind !== "part" && name.trim() && project !== LOOKING && <div className="muted add-cell-hint">Saved as {project ? `${project}/` : ""}{idFor(name)}</div>}
    </AddCellForm>
  );
}
