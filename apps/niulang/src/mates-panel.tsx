/**
 * Draw to mate in the 3D view and the Mates section of Details (Niulang D0041, batch 12 item 11; the
 * "Draw to mate" part of docs/mockups/modelling.html). The arrow's ends are found on the parts by the
 * view's ray, then named by the server's hit test (code, never a guess); the type, the readings, the
 * question and the solve come back from `niulang.mate.propose`; the moved part is shown where it would go
 * (a ghost in the agent's ink colour) until Keep (Ctrl+Enter) or Drop (Ctrl+⌫); an agent's stored proposal is kept on its row in Items (Zhinü D0380). Keys first, words with
 * every key, no toolbar (Ben, 2026-11-26).
 */
import { useEffect, useRef, useState } from "react";
import { isCoupling, type Mate, mateNumbers, movedWith, type Transform } from "@niulang/core";
import { showCombo } from "@zhinu/core";
import { useKeymap } from "./keys.tsx";
import type { DrawnArrow } from "./mate-state.ts";
import { useNiulang } from "./state.tsx";

const TYPE_WORD: Record<Mate["mate"], string> = { coincident: "coincident", distance: "distance", concentric: "concentric", insert: "insert", angle: "angle", ground: "ground", tangent: "tangent", width: "width", slot: "slot", gear: "gear", belt: "belt", rack: "rack and pinion", screw: "screw" };
/** What Flip means for a type, said as it stands (Niulang 0243); the others are "as drawn" / "flipped". */
const FLIP_WORD: Partial<Record<Mate["mate"], [string, string]>> = { gear: ["outside teeth", "ring gear, inside teeth"], belt: ["open belt", "crossed belt"], screw: ["right-hand thread", "left-hand thread"], tangent: ["outside", "inside"], rack: ["as drawn", "the other way"] };
const TYPE_ICON: Record<Mate["mate"], string> = { coincident: "▭", distance: "↕", concentric: "◎", insert: "⊙", angle: "∠", ground: "⏚", tangent: "⌒", width: "↔", slot: "⊖", gear: "⚙", belt: "∞", rack: "⇄", screw: "⌇" };

/** The first key of an action, as the index shows it. */
function useKey() {
  const km = useKeymap();
  return (a: keyof typeof km) => (km[a]?.[0] ? showCombo(km[a][0]) : "");
}

// ── In the 3D view ───────────────────────────────────────────────────────────────────────────────────

/** The arrow being drawn (J), the drawn proposal's arrow, and the ghost of where the part would go. */
export function MateLayer({ host }: { host: React.RefObject<HTMLDivElement | null> }) {
  const s = useNiulang();
  const m = s.mate;
  const [live, setLive] = useState<{ from: { x: number; y: number }; to: { x: number; y: number } }>();
  const start = useRef<{ x: number; y: number; cx: number; cy: number }>(undefined);

  // No orbit while an arrow is drawn.
  useEffect(() => {
    s.viewer.current?.setOrbit(!m.drawing);
    return () => s.viewer.current?.setOrbit(true);
  }, [m.drawing, s.loaded]);

  // The ghost: the instances the proposal moves, where it would put them.
  // A sub-assembly's parts go with it (Niulang 0243).
  const moved = m.draft ? movedWith(s.model?.instances ?? [], m.draft.proposal.solve.moved.map((x) => x.instance)) : [];
  const ghostKey = m.draft ? JSON.stringify(moved.map((id) => m.draft!.proposal.solve.transforms[id])) : "";
  useEffect(() => {
    const ts = m.draft ? Object.fromEntries(moved.map((id) => [id, m.draft!.proposal.solve.transforms[id]!])) as Record<string, Transform> : undefined;
    s.viewer.current?.setGhost(ts && Object.keys(ts).length ? ts : undefined);
  }, [ghostKey, s.loaded]);
  useEffect(() => () => s.viewer.current?.setGhost(undefined), []);

  const local = (e: React.PointerEvent) => {
    const r = host.current!.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  };
  const shown = live ?? (m.draft?.arrow ? { from: m.draft.arrow.from, to: m.draft.arrow.to } : undefined);
  const hud = m.drawing
    ? "Draw an arrow: from the part that moves onto where it goes (a hole onto a standoff, the board's bottom onto a standoff's top). Esc stops."
    : m.draft
      ? `${m.draft.arrow ? "Arrow" : m.draft.suggestion ? "Suggested" : "Selected"}: ${m.draft.mate.title} · ${TYPE_WORD[m.draft.mate.mate]}${m.draft.mate.flip ? ", flipped" : ""}`
      : undefined;

  return (
    <>
      {m.drawing && (
        <div
          className="nl-mate-capture"
          data-testid="mate-capture"
          onPointerDown={(e) => {
            (e.target as HTMLElement).setPointerCapture(e.pointerId);
            const p = local(e);
            start.current = { ...p, cx: e.clientX, cy: e.clientY };
            setLive({ from: p, to: p });
          }}
          onPointerMove={(e) => start.current && setLive({ from: { x: start.current.x, y: start.current.y }, to: local(e) })}
          onPointerUp={(e) => {
            const st = start.current;
            start.current = undefined;
            setLive(undefined);
            if (!st) return;
            const to = local(e);
            if (Math.hypot(to.x - st.x, to.y - st.y) < 6) return; // a click, not an arrow
            const v = s.viewer.current;
            const hf = v?.pickPoint(st.cx, st.cy, { preferSolid: true }), ht = v?.pickPoint(e.clientX, e.clientY, hf ? { skip: hf.instance } : {});
            const arrow: DrawnArrow = { from: { x: st.x, y: st.y }, to, ...(hf ? { hitFrom: hf } : {}), ...(ht ? { hitTo: ht } : {}) };
            m.fromArrow(arrow);
          }}
        />
      )}
      {shown && (
        <svg className="nl-mate-arrow" aria-hidden data-testid="mate-arrow">
          <Arrow from={shown.from} to={shown.to} />
        </svg>
      )}
      {hud && <div className="nl-mate-hud" data-testid="mate-hud">{hud}</div>}
    </>
  );
}

function Arrow({ from, to }: { from: { x: number; y: number }; to: { x: number; y: number } }) {
  const a = Math.atan2(to.y - from.y, to.x - from.x), h = 12;
  const p1 = { x: to.x - h * Math.cos(a - 0.45), y: to.y - h * Math.sin(a - 0.45) }, p2 = { x: to.x - h * Math.cos(a + 0.45), y: to.y - h * Math.sin(a + 0.45) };
  return (
    <g fill="none" stroke="var(--fg)" strokeWidth={2.5} strokeLinecap="round" strokeLinejoin="round">
      <path d={`M${from.x} ${from.y} L${to.x} ${to.y}`} />
      <path d={`M${p1.x} ${p1.y} L${to.x} ${to.y} L${p2.x} ${p2.y}`} />
    </g>
  );
}

// ── In Details ───────────────────────────────────────────────────────────────────────────────────────

export function MatesSection() {
  const s = useNiulang();
  const m = s.mate;
  const key = useKey();
  const a = m.mates;
  if (s.model?.kind !== "assembly") return null;
  const status = a?.solve.status;
  const badge = status === "placed" ? <span className="badge badge-verified">fully placed</span> : status === "over" ? <span className="badge badge-disputed">over-constrained</span> : status === "under" ? <span className="badge badge-acknowledged">free movements left</span> : null;
  const d = m.draft;
  return (
    <>
      {d && (
        <section data-testid="mate-proposal" className="nl-mate-proposal">
          <h3>Mate proposal <span className="badge badge-unverified">{d.suggestion ? "suggested" : d.arrow ? "from your arrow" : "from your selection"}</span></h3>
          <div className="nl-mate-kv">
            <span className="muted">Type</span>
            <span className="nl-chips">
              {d.proposal.readings.map((r, i) => (
                <button key={r.mate.mate} type="button" className={`chip${i === d.reading ? " on" : ""}`} onClick={() => i !== d.reading && m.toReading(i)}>{TYPE_WORD[r.mate.mate]}</button>
              ))}
            </span>
            <span className="muted">Ends</span>
            <span>{d.mate.title}</span>
            {(d.mate.mate === "distance" || d.mate.mate === "coincident") && (
              <>
                <span className="muted">Gap</span>
                <GapInput value={d.mate.mate === "distance" ? (d.mate.offset ?? 0) : 0} inferred={d.mate.mate === "distance"} onSet={(v) => m.setGap(v)} />
              </>
            )}
            {isCoupling(d.mate.mate) && <NumbersRow mate={d.mate} onSet={(p) => m.setNumbers(p)} />}
            {d.mate.mate !== "width" && d.mate.mate !== "slot" && (<>
            <span className="muted">Flip</span>
            <span>{(FLIP_WORD[d.mate.mate] ?? ["as drawn", "flipped"])[d.mate.flip ? 1 : 0]} <button type="button" className="mini" onClick={() => m.flip()}>Flip <kbd>{key("flipMate")}</kbd></button></span>
            </>)}
          </div>
          {d.proposal.question && <p className="nl-mate-question" data-testid="mate-question">{d.proposal.question}</p>}
          <h3>Why this type</h3>
          <p className="nl-why">{d.suggestion?.reason ?? d.proposal.readings[d.reading]?.why}</p>
          <h3>After</h3>
          <p data-testid="mate-after">{d.proposal.solve.text}</p>
          {d.proposal.fit && (
            <p className={d.proposal.fit.ok ? "level-ok" : "level-fail"} data-testid="mate-fit">
              {d.proposal.fit.ok ? "✓ Fits" : "✕ Doesn't fit"}: {d.proposal.fit.findings.filter((f) => f.level !== "warn" && f.margin !== undefined).slice(0, 4).map((f) => `${f.check} ${f.margin!.toFixed(2)} mm`).join(" · ")}
            </p>
          )}
          <div className="nl-actions">
            <button type="button" className="primary" onClick={() => m.keep()}>Keep <kbd>{key("keepProposal")}</kbd></button>
            <button type="button" className="mini" onClick={() => m.drop()}>Drop <kbd>{key("dropProposal")}</kbd></button>
          </div>
        </section>
      )}
      <section data-testid="mates">
        <h3>Mates {badge}</h3>
        {a && <p className="nl-small" data-testid="mates-status">{a.solve.text}</p>}
        {a?.mates.map((x) => {
          const c = a.solve.checks.find((k) => k.mate === x.id);
          return (
            <div key={x.id} className={`row nl-mate${x.state === "proposed" ? " nl-proposed" : ""}`} data-mate={x.id} data-state={x.state}>
              <span aria-hidden>{TYPE_ICON[x.mate]}</span> {x.title} <span className="muted nl-small">{TYPE_WORD[x.mate]}{x.flip && !isCoupling(x.mate) ? ", flipped" : ""}{x.mate === "distance" ? `, ${x.offset} mm` : isCoupling(x.mate) && x.state === "proposed" ? `, ${mateNumbers(x)}` : ""}{x.suppressed ? ", suppressed" : ""}</span>
              {x.state === "proposed" && <span className="badge badge-unverified">proposed by {x.provenance.by}</span>}
              {c && !c.holds && <span className="badge badge-disputed">misses {c.missMm.toFixed(2)} mm</span>}
              {x.reason && <div className="muted nl-small">{x.reason}</div>}
              {isCoupling(x.mate) && x.state === "kept" && <div className="nl-mate-kv"><NumbersRow mate={x} onSet={(p) => m.edit(x.id, p)} /></div>}
              <div className="nl-actions">
                {/* A proposed mate is kept or dropped on its row in Items, not here (Zhinü D0380, Niulang D0132). */}
                {x.state === "proposed" ? (
                  <span className="muted nl-small">Waiting: ✓ or ✕ on its row in the Workspace</span>
                ) : (
                  <>
                    <button type="button" className="mini" onClick={() => m.edit(x.id, { flip: !x.flip })}>Flip</button>
                    <button type="button" className="mini" onClick={() => m.edit(x.id, { suppressed: !x.suppressed })}>{x.suppressed ? "Use" : "Suppress"}</button>
                    <button type="button" className="mini" onClick={() => m.remove(x.id)}>Remove</button>
                  </>
                )}
              </div>
            </div>
          );
        })}
        {a && !a.mates.length && <p className="muted">None yet. Press <kbd>{key("mate")}</kbd> and draw an arrow from a board hole onto a standoff.</p>}
        <div className="nl-actions">
          <button type="button" className={`chip${m.drawing ? " on" : ""}`} onClick={() => m.setDrawing((x) => !x)} data-testid="mate-draw">Draw a mate <kbd>{key("mate")}</kbd></button>
          <button type="button" className="mini" onClick={() => m.suggest()}>Suggest</button>
        </div>
        {m.suggestions && (
          <div data-testid="mate-suggestions">
            <p className="nl-small">{m.suggestions.suggestions.length ? "" : m.suggestions.text}</p>
            {m.suggestions.suggestions.map((sg, i) => (
              <button key={i} type="button" className="row nl-proposed" onClick={() => m.trySuggestion(sg)}>
                {TYPE_ICON[sg.mate.mate]} {sg.mate.title} <span className="muted nl-small">{TYPE_WORD[sg.mate.mate]}</span>
                <div className="muted nl-small">{sg.reason}</div>
              </button>
            ))}
          </div>
        )}
      </section>
    </>
  );
}

/** A coupling's numbers (Niulang 0243): the teeth of both wheels, or how far it goes per turn. Never guessed: empty until known. */
function NumbersRow({ mate, onSet }: { mate: Pick<Mate, "mate" | "title"> & { ratio?: [number, number]; lead?: number }; onSet(p: { ratio?: [number, number]; lead?: number }): void }) {
  const wheels = mate.mate === "gear" || mate.mate === "belt";
  const now = wheels ? (mate.ratio ? mate.ratio.map((x) => +x.toFixed(4)).join(" : ") : "") : mate.lead ? `${+mate.lead.toFixed(4)}` : "";
  const [text, setText] = useState(now);
  useEffect(() => setText(now), [now]);
  const set = () => {
    if (text.trim() === now) return;
    const n = text.split(wheels ? /\s*[:/x×,]\s*|\s+/ : /\s+/).filter(Boolean).map(Number);
    if (wheels ? n.length === 2 && n.every((x) => x > 0) : n[0]! > 0) onSet(wheels ? { ratio: [n[0]!, n[1]!] } : { lead: n[0]! });
  };
  const label = mate.mate === "gear" ? "Teeth" : mate.mate === "belt" ? "Teeth or Ø" : "Travel";
  return (
    <>
      <span className="muted">{label}</span>
      <form onSubmit={(e) => { e.preventDefault(); set(); }} className="nl-gap">
        <input aria-label={wheels ? `${label}, first : second` : "Travel per turn in mm"} value={text} onChange={(e) => setText(e.target.value)} onBlur={set} size={8} placeholder={wheels ? "20 : 40" : undefined} title={wheels ? `Teeth (or pitch diameters) in the order of ${mate.title}; press Enter` : mate.mate === "screw" ? "mm per turn: the pitch of a single-start thread; press Enter" : "mm per turn: π × the pinion's pitch diameter; press Enter"} />{wheels ? "" : " mm a turn"}
      </form>
    </>
  );
}

function GapInput({ value, inferred, onSet }: { value: number; inferred: boolean; onSet(v: number): void }) {
  const [text, setText] = useState(`${value}`);
  useEffect(() => setText(`${Number(value.toFixed(3))}`), [value]);
  return (
    <form onSubmit={(e) => { e.preventDefault(); const v = Number.parseFloat(text); if (Number.isFinite(v)) onSet(v); }} className="nl-gap">
      <input aria-label="Gap in mm" value={text} onChange={(e) => setText(e.target.value)} size={6} className={inferred ? "nl-inferred" : undefined} title={inferred ? "Inferred from where the parts are now: type another and press Enter" : "Flush: type a gap and press Enter to keep one"} /> mm
    </form>
  );
}
