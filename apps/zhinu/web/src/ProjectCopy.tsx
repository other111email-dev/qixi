/**
 * Copying a project to and from another Qixi (Q0063): one file, made and downloaded here, opened there. Taking one in
 * shows what it would write first; nothing here is replaced unless the person says so for that cell.
 */
import { ChipChoice, FormField } from "@qixi/workbench";
import { type CopyChoice, type CopyDone, type CopyItem, type CopyMade, type CopyPlan, copySize, PROJECT_COPY_LIMITS, PROJECT_COPY_PIECE, projectOfCell, type ProjectInfo, type SessionClient } from "@zhinu/core";
import { type KeyboardEvent, type ReactNode, useEffect, useRef, useState } from "react";
import { useZhinu } from "./context.tsx";
import { download } from "./local.ts";
import type { ProjectCopyAsk } from "./project-copy-open.ts";

/** The day here, as the file's name has it (its own time is UTC). */
const day = (at: string) => (Number.isNaN(Date.parse(at)) ? at : new Date(at).toLocaleDateString("sv-SE"));
const fromBase64 = (s: string) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
async function toBase64(b: Blob): Promise<string> {
  const url = await new Promise<string>((ok, no) => {
    const r = new FileReader();
    r.onload = () => ok(r.result as string);
    r.onerror = () => no(new Error("The file couldn't be read"));
    r.readAsDataURL(b);
  });
  return url.slice(url.indexOf(",") + 1);
}

/** The shared dialog frame: focus inside, Esc closes, the focus goes back after. */
function Dialog({ title, onClose, children, actions }: { title: string; onClose(): void; children: ReactNode; actions: ReactNode }) {
  const box = useRef<HTMLDivElement>(null);
  const [before] = useState(() => document.activeElement as HTMLElement | null);
  useEffect(() => {
    box.current?.focus();
    return () => void (before?.isConnected && before.focus());
  }, []);
  const keys = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.key === "Escape") return void (e.preventDefault(), e.stopPropagation(), onClose());
    if (e.key !== "Tab" || !box.current) return;
    const all = [...box.current.querySelectorAll<HTMLElement>("button:not([disabled]), input:not([disabled]), select:not([disabled]), summary")].filter((x) => x.offsetParent !== null);
    const i = all.indexOf(document.activeElement as HTMLElement);
    if (!all.length) return;
    if (e.shiftKey && i <= 0) (e.preventDefault(), all.at(-1)!.focus());
    else if (!e.shiftKey && i === all.length - 1) (e.preventDefault(), all[0]!.focus());
  };
  return (
    <div className="help-back add-cell-back">
      <div ref={box} role="dialog" aria-modal="true" aria-label={title} tabIndex={-1} className="add-cell-dialog copy-dialog" onKeyDown={keys}>
        <div className="add-cell-form">
          <h4 className="add-cell-title">{title}</h4>
          <div className="copy-body">{children}</div>
          <div className="add-cell-actions">{actions}</div>
        </div>
      </div>
    </div>
  );
}
const Lines = ({ title, lines, open }: { title: string; lines: string[]; open?: boolean }) =>
  lines.length ? <details className="copy-lines" open={!!open}><summary>{title}</summary><ul>{lines.map((l) => <li key={l}>{l}</li>)}</ul></details> : null;

export function ProjectCopy({ ask, onClose }: { ask: ProjectCopyAsk; onClose(): void }) {
  const z = useZhinu(), client = z.src.client;
  if (!client) return <Dialog title="Copy a project" onClose={onClose} actions={<button type="button" className="mini" onClick={onClose}>Close</button>}><p>This needs the Qixi server, which keeps the knowledge base.</p></Dialog>;
  return "take" in ask ? <Take client={client} file={ask.take} onClose={onClose} /> : <Send client={client} {...ask.send} onClose={onClose} />;
}

function Send({ client, project: first, onClose }: { client: SessionClient; project?: string; onClose(): void }) {
  const z = useZhinu();
  const owner = (client.hello.access?.level ?? "owner") === "owner";
  const [projects, setProjects] = useState<ProjectInfo[]>([]);
  const [project, setProject] = useState(first ?? "");
  const [chats, setChats] = useState(false);
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [made, setMade] = useState<CopyMade>();
  const gone = useRef(false);
  useEffect(() => {
    gone.current = false; // StrictMode mounts twice
    return () => void (gone.current = true);
  }, []);
  useEffect(() => void client.call("projects.list", {}).then((l) => (setProjects(l), setProject((p) => p || projectOfCell(z.src.designId, l) || l[0]?.folder || "")), (e: Error) => setError(e.message)), [client]);
  const make = async () => {
    setError("");
    setBusy("Making the file…");
    let id: string | undefined;
    try {
      const m = await client.call("project.copy.make", { project, chats });
      id = m.id;
      const parts: Uint8Array<ArrayBuffer>[] = [];
      for (let offset = 0, done = false; !done; ) {
        if (gone.current) return;
        const r = await client.call("project.copy.read", { id, offset });
        const b = fromBase64(r.data);
        parts.push(b);
        offset += b.length;
        done = r.done;
        setBusy(`Downloading: ${copySize(offset)} of ${copySize(m.bytes)}`);
      }
      download(m.name, new Blob(parts, { type: "application/octet-stream" }));
      setMade(m);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      if (id) void client.call("project.copy.drop", { id }).catch(() => undefined);
      setBusy("");
    }
  };
  if (made) return (
    <Dialog title="Copy a project to another Qixi" onClose={onClose} actions={<button type="button" className="primary" onClick={onClose}>Done</button>}>
      <p><b>{made.name}</b> is in your downloads ({copySize(made.bytes)}: {made.cells} cell{made.cells === 1 ? "" : "s"}{made.libraryParts ? `, ${made.libraryParts} library part${made.libraryParts === 1 ? "" : "s"}` : ""}).</p>
      <p>On the other Qixi, as its owner: Add a cell…, From another Qixi, and choose this file. It shows what it would write before it writes anything.</p>
      <Lines title="Left out" lines={made.leftOut} open />
    </Dialog>
  );
  return (
    <Dialog title="Copy a project to another Qixi" onClose={onClose} actions={<>
      <button type="button" className="primary" disabled={!project || !!busy} onClick={() => void make()}>Make the file</button>
      <button type="button" className="mini" onClick={onClose}>Cancel</button>
    </>}>
      <p>One file with the whole project. Download it here, then open it on the other Qixi, a laptop's or a server's: they needn't reach each other.</p>
      <FormField label="Project">
        <select className="field-input" value={project} onChange={(e) => setProject(e.target.value)} aria-label="Project" disabled={!!busy}>
          {projects.map((p) => <option key={p.folder} value={p.folder}>{p.title}</option>)}
        </select>
      </FormField>
      <p className="muted">In it: its cells with every view, simulations and their results, history with people's names, and the library parts it uses (their models and 3D files may have their makers' own terms). Never in it: AI keys, sign-in data, invites, settings, other projects.</p>
      <p className="muted">A password written into a program's source or a note goes along with it.</p>
      {owner && <label className="copy-tick"><input type="checkbox" checked={chats} onChange={(e) => setChats(e.target.checked)} disabled={!!busy} /> Chats about this project, and drawings on its cells, too</label>}
      {busy && <p role="status">{busy}</p>}
      {error && <p role="alert" className="add-cell-error">{error}</p>}
    </Dialog>
  );
}

const CHOICE: Record<CopyChoice, string> = { add: "Add", leave: "Leave out", mine: "Keep mine", theirs: "Take theirs", both: "Keep both" };
const writes = (c: CopyChoice | undefined) => c === "add" || c === "theirs" || c === "both";
const files = (n: number, what: string) => (n ? `${n} ${n === 1 ? "file" : "files"} ${what}` : "");

function Item({ item, choice, onChoice, busy }: { item: CopyItem; choice: CopyChoice | undefined; onChoice(c: CopyChoice): void; busy: boolean }) {
  const c = item.counts, state = item.state === "new" ? "New" : item.state === "same" ? "The same here" : item.state === "elsewhere" ? "Here already" : "Different";
  return (
    <li className="copy-item" data-key={item.key}>
      <div className="copy-row"><b>{item.title}</b><span className="muted">{state}{c ? `: ${[files(c.changed, "changed"), files(c.added, "only in the file"), files(c.onlyHere, "only here")].filter(Boolean).join(", ")}` : ""}</span></div>
      {item.choices.length > 1 && <ChipChoice<CopyChoice> label={`${item.title}: what to do`} value={choice!} onChange={onChoice} options={item.choices.map((id) => ({ id, label: CHOICE[id], disabled: busy }))} />}
      {choice === "theirs" && <span className="muted">Yours goes to the trash. To go back to it: delete the one that came in, then restore yours from the trash.</span>}
      {choice === "both" && <span className="muted">The file's comes in as {item.otherName}.</span>}
      {item.note && <span className="muted">{item.note}</span>}
      {item.names && <Lines title="Which files" lines={item.names} />}
    </li>
  );
}

function Take({ client, file, onClose }: { client: SessionClient; file: File; onClose(): void }) {
  const z = useZhinu();
  const [busy, setBusy] = useState("Handing over the file…");
  const [error, setError] = useState("");
  const [plan, setPlan] = useState<CopyPlan>();
  const [choices, setChoices] = useState<Record<string, CopyChoice>>({});
  const [done, setDone] = useState<CopyDone>();
  const id = useRef<string>(undefined);
  const look = async () => {
    setBusy("Checking the file, and comparing it with what is here…");
    const p = await client.call("project.copy.look", { id: id.current! });
    setPlan(p);
    setChoices((had) => Object.fromEntries(p.items.flatMap((i) => (i.choices.length ? [[i.key, had[i.key] && i.choices.includes(had[i.key]!) ? had[i.key]! : i.choices[0]!]] : []))));
  };
  useEffect(() => {
    let on = true;
    void (async () => {
      try {
        if (file.size > PROJECT_COPY_LIMITS.packedBytes) throw new Error(`Not taken in: the file is over ${PROJECT_COPY_LIMITS.packedBytes / 1024 / 1024} MB. Nothing was changed.`);
        if (!file.size) throw new Error("Not taken in: the file is empty. Nothing was changed.");
        const started = (await client.call("project.copy.start", { bytes: file.size })).id;
        if (!on) return void client.call("project.copy.drop", { id: started }).catch(() => undefined);
        id.current = started;
        for (let offset = 0; offset < file.size && on; offset += PROJECT_COPY_PIECE) {
          await client.call("project.copy.add", { id: started, offset, data: await toBase64(file.slice(offset, offset + PROJECT_COPY_PIECE)) });
          if (on) setBusy(`Handing over the file: ${copySize(Math.min(file.size, offset + PROJECT_COPY_PIECE))} of ${copySize(file.size)}`);
        }
        if (on) await look();
      } catch (e) {
        if (on) setError((e as Error).message);
      } finally {
        if (on) setBusy("");
      }
    })();
    return () => {
      on = false;
      if (id.current) void client.call("project.copy.drop", { id: id.current }).catch(() => undefined);
    };
  }, [client, file]);

  const take = async () => {
    if (!plan) return;
    setError("");
    setBusy("Taking it in…");
    try {
      const r = await client.call("project.copy.take", { id: plan.id, stamp: plan.stamp, choices });
      const cells = r.written.flatMap((w) => (w.design ? [w.design] : [])), mine = z.prefs.workspace?.zhinu ?? [];
      const more = cells.filter((c) => !mine.includes(c));
      if (more.length) z.setPrefs({ workspace: { zhinu: [...mine, ...more] } });
      await z.src.refreshDesigns();
      setDone(r);
    } catch (e) {
      // What is here may have changed: what is shown is made anew, the choices kept.
      const said = (e as Error).message;
      await look().catch(() => setPlan(undefined));
      setError(said);
    } finally {
      setBusy("");
    }
  };
  const open = (cell: string) => (window.dispatchEvent(new CustomEvent("zhinu-open-cell-front", { detail: { cell } })), onClose());

  if (done) return (
    <Dialog title={`Taken in: ${done.project.title}`} onClose={onClose} actions={<button type="button" className="primary" onClick={onClose}>Done</button>}>
      <ul className="copy-list">
        {done.written.map((w) => <li key={w.key} className="copy-item"><div className="copy-row"><b>{w.title}</b>{w.design ? <button type="button" className="mini" onClick={() => open(w.design!)}>Open</button> : <span className="muted">{w.path}</span>}</div></li>)}
      </ul>
      {done.kept.length > 0 && <p className="muted">Everything else stayed as it was here.</p>}
      {done.trash && <p className="muted">What was replaced is in the trash. To go back to it: delete the one that came in, then Files, right-click empty space, Trash…, Restore.</p>}
      <Lines title="To know" lines={done.notes} open />
    </Dialog>
  );
  const items = plan?.items ?? [], ask = items.filter((i) => i.state !== "same"), same = items.filter((i) => i.state === "same");
  const any = items.some((i) => writes(choices[i.key]));
  return (
    <Dialog title={plan ? `Take in ${plan.project.title}` : "Take in a project"} onClose={onClose} actions={<>
      <button type="button" className="primary" disabled={!plan || !any || !!busy} onClick={() => void take()}>Take in</button>
      <button type="button" className="mini" onClick={onClose}>Cancel</button>
    </>}>
      {plan && <>
        <p>Made by {plan.sentBy}{plan.sentAt ? ` on ${day(plan.sentAt)}` : ""}: {plan.files} files, {copySize(plan.bytes)}. {plan.project.here ? <>It goes into your project <b>{plan.project.folder}</b>.</> : <>It becomes a new project, <b>{plan.project.folder}</b>.</>} Nothing is written yet.</p>
        <p>Only take in files from your own machines or from people you trust: a simulation in it may run commands on this computer.</p>
        {ask.length > 0 && <ul className="copy-list">{ask.map((i) => <Item key={i.key} item={i} choice={choices[i.key]} onChoice={(c) => setChoices((h) => ({ ...h, [i.key]: c }))} busy={!!busy} />)}</ul>}
        {same.length > 0 && <p className="muted">The same here, nothing to do: {same.map((i) => i.title).join(", ")}.</p>}
        <Lines title={`To know before (${plan.warnings.length})`} lines={plan.warnings} open />
        <Lines title="What the sender's Qixi left out" lines={plan.leftOut} />
        <p className="muted">The names in it, and what they say was checked, are the sender's word: what somebody checked there shows here as unverified, with who the file says checked it.</p>
      </>}
      {busy && <p role="status">{busy}</p>}
      {error && <p role="alert" className="add-cell-error">{error}</p>}
    </Dialog>
  );
}
