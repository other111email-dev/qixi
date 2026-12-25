/** Where the breadboard stands in its cell's assembly (batch 47 item 3), typed; and which of the assembly's parts a servo is. */
import { useState } from "react";
import type { BreadboardPlace, WiringView } from "@zhinu/core";

export function PlaceForm({ view, start, instances, save, remove, done }: { view: WiringView; start: BreadboardPlace; instances: { id: string; name: string }[]; save(p: { at: [number, number, number]; turn: number; parts: Record<string, string> }): void; /** It stands there already: take it out again. */ remove?: () => void; done(): void }) {
  const [text, setText] = useState([start.at[0], start.at[1], start.at[2], start.turn].map((v) => String(+v.toFixed(1))));
  const [parts, setParts] = useState<Record<string, string>>(() => Object.fromEntries(Object.entries(start.parts).map(([r, p]) => [r, p.instance])));
  const servos = view.parts.filter((p) => p.kind === "servo"), nums = text.map((t) => (t.trim() ? Number(t) : NaN)), bad = nums.some((n) => !Number.isFinite(n));
  const put = () => { if (!bad) save({ at: [nums[0]!, nums[1]!, nums[2]!], turn: nums[3]!, parts }); };
  const keys = (e: React.KeyboardEvent) => { e.stopPropagation(); if (e.key === "Enter" && (e.target as HTMLElement).tagName === "INPUT") put(); else if (e.key === "Escape") done(); };
  return (
    <div className="nl-tool-row" data-testid="breadboard-place" role="group" aria-label="Where the breadboard stands" onKeyDown={keys}>
      <span className="nl-small"><b>Breadboard at</b></span>
      {["x", "y", "z"].map((n, i) => <label key={n} className="nl-small">{n} <input className="field-input nl-num" type="text" inputMode="decimal" aria-label={`${n} (mm)`} value={text[i]} onChange={(e) => setText(text.map((t, k) => (k === i ? e.target.value : t)))} /> mm</label>)}
      <label className="nl-small">turned <input className="field-input nl-num" type="text" inputMode="decimal" aria-label="Turned (°)" value={text[3]} onChange={(e) => setText(text.map((t, k) => (k === 3 ? e.target.value : t)))} /> °</label>
      {servos.map((p) => (
        <label key={p.ref} className="nl-small">{p.ref} is{" "}
          <select className="field-input" aria-label={`Which part ${p.ref} is`} value={parts[p.ref] ?? ""} onChange={(e) => setParts(({ [p.ref]: _, ...rest }) => (e.target.value ? { ...rest, [p.ref]: e.target.value } : rest))}>
            <option value="">beside the breadboard</option>
            {parts[p.ref] && !instances.some((i) => i.id === parts[p.ref]) && <option value={parts[p.ref]}>a part that is gone</option>}
            {instances.map((i) => <option key={i.id} value={i.id}>{i.name}</option>)}
          </select>
        </label>
      ))}
      <button type="button" className="primary" disabled={bad} title={bad ? "Type numbers" : undefined} onClick={put}>Save</button>
      {remove && <button type="button" className="mini" onClick={remove}>Take it out</button>}
      <button type="button" className="mini" onClick={done}>Cancel</button>
    </div>
  );
}
