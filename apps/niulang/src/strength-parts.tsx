/** What the rows of the strength simulation (0251) and of the natural frequencies and heat (0261) share: number boxes, the mesh size, the material's values, the switch between them. */
import { type ReactNode, useRef, useState } from "react";
import { holder } from "@qixi/workbench/reconnect";
import { type MechanicalValues, sig, type StrengthMaterial, type Study } from "@niulang/core";
import { cancelStrength, strengthNow, switchStudy } from "./strength-open.tsx";

export const num = (x: string) => (x.trim() && Number.isFinite(Number(x)) ? Number(x) : undefined);

/** A box for a number: Enter does `enter`, Esc closes the rows. */
export const numBox = (value: string, on: (x: string) => void, label: string, enter?: () => void, placeholder = "") => (
  <input className="field-input nl-num" type="text" inputMode="decimal" spellCheck={false} value={value} aria-label={label} placeholder={placeholder} onChange={(e) => on(e.target.value)}
    onKeyDown={(e) => { e.stopPropagation(); if (e.key === "Enter") { e.preventDefault(); enter?.(); } else if (e.key === "Escape") { e.preventDefault(); cancelStrength(); } }} />
);

const STUDIES: [Study, string][] = [["strength", "Strength"], ["vibration", "Vibration"], ["heat", "Heat"]];
/** Which study of the part: they share its held faces, material and mesh size. */
export function StudyChips({ now }: { now: Study }) {
  return <span className="nl-chips" role="group" aria-label="What is worked out">{STUDIES.map(([k, words]) => <button key={k} type="button" className={`chip${now === k ? " on" : ""}`} aria-pressed={now === k} onClick={() => switchStudy(k)}>{words}</button>)}</span>;
}

/** The mesh size's box. `flush` before a run saves what was just typed (false: it is no size); `saving` is done when it is saved. */
export function useMeshSize(say: (error: string) => void) {
  const [typed, setTyped] = useState<string>();
  const saving = useRef<Promise<unknown>>(Promise.resolve());
  const flushNow = useRef<() => boolean>(() => true);
  return {
    flush: () => flushNow.current(),
    saving: () => saving.current,
    box(size: number | undefined, auto: number | undefined, save: (size: number | null) => Promise<unknown>): ReactNode {
      const flush = () => {
        if (typed === undefined) return true;
        const x = num(typed);
        if (typed.trim() && !(x! > 0)) {
          say("The mesh size is a number of mm, larger than 0; empty is automatic");
          return false;
        }
        setTyped(undefined);
        if ((x ?? null) !== (size ?? null)) saving.current = save(x ?? null);
        return true;
      };
      flushNow.current = flush;
      return (
        <>
          <span className="nl-small" title="The first mesh's size; a second one, 1.6 times finer, checks it. Larger is quicker and takes less memory. Empty: automatic, made larger where the finer mesh wouldn't fit">mesh size</span>
          <span onBlur={flush}>{numBox(typed ?? size?.toString() ?? "", setTyped, "Mesh size (mm)", flush, auto !== undefined ? `auto ${sig(auto)}` : "auto")}</span><span className="nl-small">mm</span>
        </>
      );
    },
  };
}

type Values = { youngs: number | null; poisson: number | null; yield: number | null; from: string | null };
type Typed = Record<"youngs" | "poisson" | "yield" | "from", string>;
/** What was typed and not saved, by body: still there when the row opens again. */
const typedValues = new Map<string, Typed>();
const holds = holder(); // the page, also while the row is closed
/** The material's values for this part, by hand, in place of the ones known (shown faintly). */
export function ValuesRow({ own, known, say, save }: { own: StrengthMaterial | undefined; known: MechanicalValues | undefined; say(error: string): void; save(v: Values): void }) {
  const now = strengthNow(), body = `${now?.item}\n${now?.body}`;
  const [v, keep] = useState<Typed>(typedValues.get(body) ?? { youngs: own?.youngs?.toString() ?? "", poisson: own?.poisson?.toString() ?? "", yield: own?.yield?.toString() ?? "", from: own?.from ?? "" });
  const setV = (x: Typed) => { typedValues.set(body, x); holds(true); keep(x); };
  const done = () => {
    if ((["youngs", "poisson", "yield"] as const).some((k) => v[k].trim() && num(v[k]) === undefined)) return say("A material value is a number");
    typedValues.delete(body);
    holds(typedValues.size > 0);
    save({ youngs: num(v.youngs) ?? null, poisson: num(v.poisson) ?? null, yield: num(v.yield) ?? null, from: v.from.trim() || null });
  };
  return (
    <div className="nl-tool-row" data-testid="strength-values">
      <span className="nl-small">For this part, from its data sheet:</span>
      <span className="nl-small">stiffness (Young's modulus)</span>{numBox(v.youngs, (x) => setV({ ...v, youngs: x }), "Stiffness, Young's modulus (MPa)", done, own?.youngs ? "" : known?.youngs?.toString())}<span className="nl-small">MPa</span>
      <span className="nl-small">Poisson's ratio</span>{numBox(v.poisson, (x) => setV({ ...v, poisson: x }), "Poisson's ratio", done, known?.poisson?.toString())}
      <span className="nl-small">yield strength</span>{numBox(v.yield, (x) => setV({ ...v, yield: x }), "Yield strength (MPa)", done, known?.yield?.toString())}<span className="nl-small">MPa</span>
      <input className="field-input nl-strength-from" type="text" value={v.from} aria-label="Where the values are from" placeholder="where they are from" onChange={(e) => setV({ ...v, from: e.target.value })}
        onKeyDown={(e) => { e.stopPropagation(); if (e.key === "Enter") { e.preventDefault(); done(); } }} />
      <button type="button" className="mini" onClick={done}>Save</button>
    </div>
  );
}
