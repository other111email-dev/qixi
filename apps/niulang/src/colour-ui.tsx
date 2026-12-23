/**
 * Colours for people (batch 28 e13, Niulang D0227): a Colour row on the feature's card and on the part's card (one
 * per body), and right-click a face → Colour…. Each is the shared UI's `.chip` pills with a colour dot (style.css
 * `.chip .dot`), a free #rrggbb box and Clear: words on the buttons. Everything goes through `colour.set`, the same
 * command the agent's `niulang_colour` runs (one command API), so undo, history and provenance follow.
 */
import { BodyMenuItems } from "./feature-tools.tsx";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { parseColour } from "@niulang/core";
import { startExactForm } from "./exact-form.tsx";
import { useNiulang } from "./state.tsx";

/** The colours offered as pills (colour.ts's names); anything else by #rrggbb. */
export const COLOUR_CHOICES = ["red", "orange", "yellow", "green", "blue", "purple", "white", "grey", "black", "silver"] as const;

type Target = { ref: string } | { feature: string } | { body: string } | { item: string };

/** Set or clear a colour through the command API, then reload the cell (the views repaint). */
export function useSetColour() {
  const s = useNiulang();
  return (target: Target, colour: string | null) =>
    s.run(colour ? "Colouring…" : "Clearing the colour…", async () => {
      await s.call("colour.set", { ...target, colour });
      if (s.model) await s.reload(s.model.id);
    });
}

/** The pills, the #rrggbb box and Clear; `value` is the colour set now ("#rrggbb"), if any. */
export function ColourChips({ value, onSet, testid, className = "nl-chips" }: { value?: string | undefined; onSet(colour: string | null): void; testid?: string; className?: string }) {
  const [text, setText] = useState(value ?? "");
  useEffect(() => setText(value ?? ""), [value]);
  const hex = parseColour(text);
  return (
    <div className={className} data-testid={testid}>
      {COLOUR_CHOICES.map((c) => {
        const h = parseColour(c)!;
        return (
          <button key={c} type="button" className={`chip${value === h ? " on" : ""}`} aria-pressed={value === h} onClick={() => onSet(c)} title={h}>
            <span className="dot swatch" style={{ background: h }} />{c}
          </button>
        );
      })}
      <input type="text" size={8} value={text} placeholder="#rrggbb" aria-label="Colour as #rrggbb" onChange={(e) => setText(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter" && hex) onSet(hex); }} />
      <button type="button" className="mini" disabled={!hex || hex === value} onClick={() => hex && onSet(hex)}>Set</button>
      {value && <button type="button" className="mini" onClick={() => onSet(null)}>Clear</button>}
    </div>
  );
}

/** One Colour row of a card: its label, the colour now and where it comes from, and the pills behind Change…. */
export function ColourRow({ label = "Colour", value, under, target, testid = "colour-row" }: { label?: string; value?: string | undefined; under?: string | undefined; target: Target; testid?: string }) {
  const [open, setOpen] = useState(false);
  const set = useSetColour();
  return (
    <div className="info-line" data-testid={testid} data-colour={value ?? ""}>
      <span className="muted">{label}: </span>
      {value ? <><span className="chip"><span className="dot swatch" style={{ background: value }} />{value}</span></> : <span className="muted">{under ? `none set (shows ${under})` : "none set"}</span>}
      {" "}<button type="button" className="link" aria-expanded={open} onClick={() => setOpen((o) => !o)}>{open ? "Done" : value ? "Change…" : "Colour…"}</button>
      {open && <ColourChips value={value} onSet={(c) => void set(target, c)} testid={`${testid}-chips`} />}
    </div>
  );
}

/**
 * Right-click a face → Colour… (Niulang D0227): a small menu at the pointer; Colour… opens the pills for that face's
 * named ref (a face with no name can't keep a colour yet: the menu says so). Esc or a click elsewhere closes it.
 */
export function FaceColourMenu({ menu, onClose }: { menu: { body: string; face: number; x: number; y: number }; onClose(): void }) {
  const s = useNiulang();
  const set = useSetColour();
  const [picking, setPicking] = useState(false);
  const ref = s.viewer.current?.refOfFace(menu.body, menu.face);
  const spec = s.viewer.current?.bodySpec(menu.body);
  const own = ref ? spec?.view.colours?.refs.find(([r, , from]) => r === ref.id && from === "face")?.[1] : undefined;
  const box = useRef<HTMLDivElement>(null);
  // Kept inside the 3D view (else the window): moved left / up by what would run past its edge, measured after each size change.
  const [at, setAt] = useState({ x: menu.x, y: menu.y });
  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    const r = el.getBoundingClientRect();
    const host = el.closest(".nl-canvas")?.getBoundingClientRect() ?? { left: 0, top: 0, right: window.innerWidth, bottom: window.innerHeight };
    const x = Math.max(host.left + 4, Math.min(menu.x, host.right - r.width - 4));
    const y = Math.max(host.top + 4, Math.min(menu.y, host.bottom - r.height - 4));
    if (x !== at.x || y !== at.y) setAt({ x, y });
  }, [menu.x, menu.y, picking, at.x, at.y]);
  useEffect(() => {
    const away = (e: PointerEvent) => { if (!box.current?.contains(e.target as Node)) onClose(); };
    const esc = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); };
    window.addEventListener("pointerdown", away);
    window.addEventListener("keydown", esc);
    return () => { window.removeEventListener("pointerdown", away); window.removeEventListener("keydown", esc); };
  }, [onClose]);
  return (
    <div ref={box} className="ctx-menu" role="menu" data-testid="face-menu" style={{ left: at.x, top: at.y }} onPointerDown={(e) => e.stopPropagation()} aria-label={ref ? ref.name : `Face ${menu.face}`}>
      {!picking && <button role="menuitem" type="button" disabled={!ref} title={ref ? undefined : "Name this face first (its card's Name…): a colour is kept on a named face"} onClick={() => setPicking(true)}>Colour…</button>}
      {!picking && spec && s.model?.kind === "item" && <BodyMenuItems body={spec.view.body.id} mesh={!!spec.view.body.mesh} act={(fn) => () => { onClose(); fn(); }} />}
      {!picking && spec?.view.body.mesh && s.model?.kind === "item" && <button role="menuitem" type="button" title="An exact body from this mesh, beside it: shown before it is kept" onClick={() => { startExactForm(s, undefined, menu.body); onClose(); }}>Make exact…</button>}
      {picking && ref && (
        <>
          <div className="menu-label">{ref.name}</div>
          <ColourChips value={own} testid="face-colour-chips" className="menu-chips" onSet={(c) => { void set({ ref: ref.id }, c); onClose(); }} />
        </>
      )}
    </div>
  );
}
