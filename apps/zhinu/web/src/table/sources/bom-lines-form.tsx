/**
 * What no view of a cell holds (Qixi Q0115; @zhinu/core bom-lines.ts), in What's in it and To buy: the form that adds a
 * line to a cell's BOM or changes one, whether a part is bought or made, and what powers it. Part of the design, so it is
 * written with the cell, for everybody; Undo stays until the next change.
 */
import { type AddedKind, type AddedLine, AS_DRAWN, type BomLinesChange, type BomPart, type WholeBom } from "@zhinu/core";
import { useState } from "react";
import { useZhinu } from "../../context.tsx";
import { can } from "../../role.ts";
import { toast } from "../TableView.tsx";

const words = (e: unknown) => (e instanceof Error ? e.message : String(e));
const KIND_WORD: Record<AddedKind, string> = { buy: "To buy", make: "To make", program: "Program" };

interface Form { cell: string; title: string; variants: string[]; line: Partial<AddedLine> }
export interface Lines {
  /** Whether this person may change the design here. */
  may: boolean;
  form: Form | undefined;
  close(): void;
  /** Open the form: for a new line of a cell, or for one that is there. */
  open(cell: string, line?: string | { powers: true }): void;
  change(cell: string, change: BomLinesChange, said: string): void;
  done: { said: string; undo(): void } | undefined;
}

export function useLines(w: WholeBom | undefined): Lines {
  const z = useZhinu(), client = z.src.client;
  const [form, setForm] = useState<Form>(), [done, setDone] = useState<Lines["done"]>();
  const may = !!client && client.hello.connection !== "local" && can(client, "edit_design");
  const change = (cell: string, c: BomLinesChange, said: string) => {
    client!.call("bom.setLines", { cell, change: c }).then((r) => {
      setForm(undefined);
      setDone({ said, undo: () => void client!.call("bom.setLines", { cell, change: r.undo }).then(() => setDone(undefined), (e) => toast(words(e))) });
    }, (e) => toast(words(e)));
  };
  const open = (cell: string, line?: string | { powers: true }) => {
    client!.call("cell.table", { cell }).then(({ table }) => {
      const had = typeof line === "string" ? table?.lines?.find((l) => l.id === line) : undefined;
      if (typeof line === "string" && !had) return toast("That line was removed since");
      const variants = (table?.rows ?? []).filter((r) => r.kind !== "simulation").map((r) => r.row);
      setForm({ cell, title: Object.values(w?.parts ?? {}).find((p) => p.cell === cell && p.id.startsWith("cell:") && !p.config)?.name ?? (cell === w?.cell ? w.title : cell), variants: variants.length ? variants : [AS_DRAWN], line: had ?? (typeof line === "object" ? line : {}) });
    }, (e) => toast(words(e)));
  };
  return { may, form, close: () => setForm(undefined), open, change, done };
}

/** The line that says what was changed, and the form while it is open. */
export function LinesBar({ lines }: { lines: Lines }) {
  const { form, done } = lines;
  return (
    <>
      {done && !form && <div className="bw-ai bw-line" role="status"><span>{done.said}</span><button type="button" className="mini" onClick={done.undo}>Undo</button></div>}
      {form && <LineForm key={`${form.cell} ${form.line.id ?? ""}`} form={form} lines={lines} />}
    </>
  );
}

function LineForm({ form, lines }: { form: Form; lines: Lines }) {
  const { line } = form, several = form.variants.length > 1;
  const [text, setText] = useState({ name: line.name ?? "", qty: String(line.qty ?? 1), maker: line.maker ?? "", mpn: line.mpn ?? "", version: line.version ?? "", link: line.link ?? "", note: line.note ?? "" });
  const [kind, setKind] = useState<AddedKind>(line.kind ?? "buy");
  // A variant that is gone stays named until somebody changes the choice.
  const [inThese, setInThese] = useState<ReadonlySet<string>>(new Set(line.variants ?? form.variants));
  const set = (k: keyof typeof text) => (e: { target: { value: string } }) => setText({ ...text, [k]: e.target.value });
  const input = (k: keyof typeof text, label: string) => <input className="field-input" aria-label={label} placeholder={label} value={text[k]} onChange={set(k)} />;
  const save = () => {
    const { qty, ...rest } = text, named = Object.fromEntries(Object.entries(rest).map(([k, v]) => [k, v.trim()]).filter(([, v]) => v)) as { name: string };
    const chosen = form.variants.filter((v) => inThese.has(v));
    if (several && !chosen.length) return toast("Choose at least one variant that has it");
    if (named.name === undefined) return toast("Give it a name");
    if (kind === "program") for (const k of ["maker", "mpn"] as const) delete (named as Partial<AddedLine>)[k];
    const link = (named as Partial<AddedLine>).link;
    lines.change(form.cell, {
      set: [{ ...named, ...(link && !/^[a-z]+:/i.test(link) ? { link: `https://${link}` } : {}), ...(line.id ? { id: line.id } : {}), qty: Number(qty), kind, ...(several && chosen.length < form.variants.length ? { variants: chosen } : {}), ...(line.powers ? { powers: true as const } : {}) }],
      ...(line.id && line.at ? { was: { [line.id]: line.at } } : {}),
    }, `${line.id ? "Changed" : "Added"} ${named.name}.`);
  };
  return (
    <form className="bw-build bw-form" aria-label={line.id ? `Change ${line.name}` : "Add a part"} onSubmit={(e) => { e.preventDefault(); save(); }} onKeyDown={(e) => { if (e.key === "Escape") (e.stopPropagation(), lines.close()); }}>
      <b>{line.id ? `Change ${line.name}` : line.powers ? `What powers ${form.title}?` : `Add to ${form.title}`}</b>
      {!line.id && <small className="muted">For what isn't drawn: a battery, wires, glue, a phone app. It is kept with the design.</small>}
      <div className="bw-line">
        <input className="field-input" autoFocus aria-label="Name" placeholder="Name" value={text.name} onChange={set("name")} />
        <label>How many in each <input type="number" min={1} step={1} className="field-input bw-count" value={text.qty} onChange={set("qty")} /></label>
        <span className="bw-line" role="group" aria-label="Kind">{(Object.keys(KIND_WORD) as AddedKind[]).map((k) => <button key={k} type="button" className={`chip${kind === k ? " on" : ""}`} aria-pressed={kind === k} onClick={() => setKind(k)}>{KIND_WORD[k]}</button>)}</span>
      </div>
      <div className="bw-line">
        {kind !== "program" && <>{input("maker", "Maker")}{input("mpn", "Maker's number")}</>}
        {input("version", "Version")}{input("link", "Link")}{input("note", "Note")}
      </div>
      {several && <div className="bw-line" role="group" aria-label="In which variants">In {form.variants.map((v) => <label key={v}><input type="checkbox" checked={inThese.has(v)} onChange={() => { const s = new Set(inThese); if (!s.delete(v)) s.add(v); setInThese(s); }} /> {v}</label>)}</div>}
      <div className="bw-line"><button type="submit" className="mini">{line.id ? "Save" : "Add"}</button><button type="button" className="mini" onClick={lines.close}>Cancel</button></div>
    </form>
  );
}

/** In a part's card: the lines it was added by, and whether it is bought or made. */
export function LineCard({ w, p, lines }: { w: WholeBom; p: BomPart; lines: Lines }) {
  const cell = p.cell, asks = p.correctable && cell && cell !== w.cell && p.kind !== "board" && !p.problem, made = p.kind !== "part";
  const say = (got: "buy" | "make" | null) => lines.change(cell!, { got }, got ? `${p.name} is ${got === "buy" ? "bought" : "made"}.` : `Whether ${p.name} is bought or made is worked out again.`);
  return (
    <>
      {p.added && (
        <div>
          <b>Added by hand</b>
          {(p.version || p.link || p.note) && <div>{p.version && <div>Version {p.version}</div>}{p.link && <div><a href={p.link} target="_blank" rel="noopener noreferrer">{p.link}</a></div>}{p.note && <div>{p.note}</div>}</div>}
          {lines.may && p.added.map((a) => (
            <div key={`${a.cell} ${a.id}`} className="bw-line">
              {p.added!.length > 1 && <span className="muted">{a.cell}</span>}
              <button type="button" className="mini" onClick={() => lines.open(a.cell, a.id)}>Change…</button>
              <button type="button" className="mini" onClick={() => lines.change(a.cell, { remove: [a.id] }, `Removed ${p.name}.`)}>Remove</button>
            </div>
          ))}
        </div>
      )}
      {asks && (
        <div>
          <b>Bought or made</b>
          <div className="bw-line" role="group" aria-label="Bought or made">
            <button type="button" className={`chip${made ? "" : " on"}`} aria-pressed={!made} disabled={!lines.may} onClick={() => say("buy")}>Bought</button>
            <button type="button" className={`chip${made ? " on" : ""}`} aria-pressed={made} disabled={!lines.may} onClick={() => say("make")}>Made</button>
            {p.got && lines.may && <button type="button" className="mini" onClick={() => say(null)}>Work it out again</button>}
          </div>
          <small className="muted">{p.got ? "Somebody said so. It is kept with the design." : p.kind === "unit" ? "Worked out: it is made of the parts in it." : "Worked out from its files. Correct it if that is wrong."}</small>
        </div>
      )}
    </>
  );
}
