/**
 * Making assemblies from the app (Niulang D0086, D0087; batch 16 item 1): "New assembly…" (a title and the parts,
 * each with how many), and "Add a part…" to an assembly. Since batch 25 L9 (Niulang 0218) they are asked for from the
 * workspace's right-click menu (and the dropdown's New assembly…), not by buttons in the tree: the form opens under
 * the workspace's tree, asked for with `askAssemblyForm` (a request kept until the form takes it, so one asked for
 * while the Files window is still opening isn't lost; batch 25 review). Every change
 * is a session command (`niulang.assembly.create` / `.add`, Zhinü D0004); the new assembly arrives in the items
 * through kbChanged (D0052) and opens. Shared look (.chip, .mini, primary, inputs).
 */
import { useEffect, useState } from "react";
import { NEW_ASSEMBLY_EVENT } from "./item-sections.ts";
import { useNiulang } from "./state.tsx";

/** What the form is asked for: New assembly… with these parts picked, or Add a part… to this assembly. */
export type AssemblyAsk = { kind: "new"; parts: string[] } | { kind: "add"; into: string };
let pending: AssemblyAsk | undefined;
/**
 * Ask the assembly form (under the workspace) for New assembly… or Add a part…. The request waits until a form takes
 * it: the form may not be mounted yet (the dropdown opens the Files window first, which starts closed).
 */
export function askAssemblyForm(ask: AssemblyAsk): void {
  pending = ask;
  window.dispatchEvent(new Event(NEW_ASSEMBLY_EVENT));
}

export function AssemblyForm() {
  const s = useNiulang();
  const [open, setOpen] = useState<"new" | "add">();
  const [title, setTitle] = useState("");
  const [qty, setQty] = useState<Record<string, number>>({});
  const [target, setTarget] = useState("");
  const [done, setDone] = useState<string>();
  // The assembly Add a part… adds to (the workspace's right-click on an assembly).
  const [into, setInto] = useState("");
  // The dropdown's "New assembly…" (one-dropdown, Niulang D0106) and the workspace's right-click ask for these forms;
  // a request made before this form was mounted is taken when it mounts.
  useEffect(() => {
    const take = () => {
      const a = pending;
      pending = undefined;
      if (!a) return;
      setDone(undefined);
      if (a.kind === "new") {
        setOpen("new");
        // Not the assembly an earlier Add a part… was for (review fix): every part can be picked.
        setInto("");
        setQty(Object.fromEntries(a.parts.map((p) => [p, 1])));
      } else {
        setOpen("add");
        setInto(a.into);
        setTarget("");
      }
    };
    take();
    window.addEventListener(NEW_ASSEMBLY_EVENT, take);
    return () => window.removeEventListener(NEW_ASSEMBLY_EVENT, take);
  }, []);
  const parts = s.items.filter((i) => i.cellKind !== "assembly" || i.id !== into);
  const item = s.items.find((i) => i.id === into);

  if (!open) return done ? <div className="nl-actions" data-testid="assembly-actions"><span className="muted nl-small" role="status">{done}</span></div> : null;

  const create = async () => {
    const picked = Object.entries(qty).filter(([, n]) => n > 0).map(([id, n]) => ({ item: id, qty: n }));
    const r = await s.run("Making the assembly…", () => s.call("assembly.create", { title: title.trim() || "Assembly", parts: picked }));
    if (!r) return;
    setOpen(undefined);
    setDone(r.text);
    await s.loadItems();
    s.open(r.item.id);
  };
  const add = async () => {
    const [assembly, part] = [into, target];
    if (!assembly || !part) return;
    const r = await s.run("Adding…", () => s.call("assembly.add", { assembly, item: part }));
    if (!r) return;
    setOpen(undefined);
    setDone(r.text);
    await s.loadItems();
    if (s.selected === assembly) await s.reload(assembly);
    else s.open(assembly);
  };

  if (open === "add") {
    const options = parts.filter((p) => p.id !== into);
    return (
      <form className="nl-form" aria-label="Add a part" onSubmit={(e) => { e.preventDefault(); void add(); }}>
        <h3>Add a part to {item?.title ?? into}</h3>
        <select className="field-input" aria-label="Part" value={target} onChange={(e) => setTarget(e.target.value)}>
          <option value="">a part…</option>
          {options.map((o) => <option key={o.id} value={o.id}>{o.title}</option>)}
        </select>
        <div className="nl-actions">
          <button type="submit" className="primary" disabled={!target || !!s.busy}>Add</button>
          <button type="button" className="mini" onClick={() => setOpen(undefined)}>Close</button>
        </div>
      </form>
    );
  }

  return (
    <form className="nl-form" aria-label="New assembly" onSubmit={(e) => { e.preventDefault(); void create(); }}>
      <h3>New assembly</h3>
      <input className="field-input" placeholder="Title, e.g. Scissors" value={title} onChange={(e) => setTitle(e.target.value)} aria-label="Assembly title" />
      <div className="muted nl-small">Parts (each goes beside the others; mate them after):</div>
      <div className="nl-chips" data-testid="assembly-parts">
        {parts.map((p) => {
          const n = qty[p.id] ?? 0;
          return (
            <span key={p.id} className="nl-chips">
              <button type="button" className={`chip${n ? " on" : ""}`} aria-pressed={!!n} onClick={() => setQty((q) => ({ ...q, [p.id]: n ? 0 : 1 }))}>{p.title}{n > 1 ? ` ×${n}` : ""}</button>
              {n > 0 && <button type="button" className="mini" aria-label={`One more ${p.title}`} onClick={() => setQty((q) => ({ ...q, [p.id]: n + 1 }))}>+1</button>}
            </span>
          );
        })}
      </div>
      <div className="nl-actions">
        <button type="submit" className="primary" disabled={!!s.busy || !title.trim()}>Make it</button>
        <button type="button" className="mini" onClick={() => setOpen(undefined)}>Close</button>
      </div>
    </form>
  );
}
