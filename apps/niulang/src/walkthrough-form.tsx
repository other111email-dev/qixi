/**
 * An assembly's walkthrough in its 3D view (batch 46 item 12, Niulang 0260), under the picture so that nothing of it is
 * covered: played on the card Zhinü plays its own on, and its editor. A step lights the parts it is about, shows those in
 * place as they are and the rest faint, moves parts apart only for show, and turns to the step's angle; the whole
 * assembly stays in view (the exception to Qixi Q0044: what a walkthrough is for). Closing puts parts and view back.
 */
import { useEffect, useRef, useState } from "react";
import { plainError, Refused, useAnswer, useWalkthroughKeys, WalkthroughCard } from "@qixi/workbench";
import { type AssemblyWalkthrough, placedAt, creditWords, proposedWords, stepPose, type Transform, type Vec3, type WalkStep, type WalkStepDraft, walkthroughBox } from "@niulang/core";
import { refitRoutes } from "./route-panel.tsx";
import { useNiulang } from "./state.tsx";
import { cancelWalk, patchWalk, useWalk, walkNow, walkPart } from "./walkthrough-open.tsx";
import type { Viewer } from "./viewer.ts";

const MOVE_MS = 420;
const WAYS: [string, Vec3 | null][] = [["Automatic", null], ["+X", [1, 0, 0]], ["−X", [-1, 0, 0]], ["+Y", [0, 1, 0]], ["−Y", [0, -1, 0]], ["+Z", [0, 0, 1]], ["−Z", [0, 0, -1]]];
const sameDir = (a: Vec3 | null | undefined, b: Vec3 | null | undefined) => (a && b ? a.every((x, k) => Math.abs(x - b[k]!) < 1e-4) : !a && !b);

export function WalkthroughForm() {
  const s = useNiulang();
  const o = useWalk();
  const model = s.model;
  const mine = !!o && model?.kind === "assembly" && model.id === o.item;
  const all = o?.answer?.walkthroughs ?? [];
  const view = all.find((w) => w.walkthrough.id === o?.id) ?? all[0];
  const w = view?.walkthrough;
  const at = w ? Math.max(0, Math.min(w.steps.length - 1, o?.step ?? 0)) : 0;
  const step = w?.steps[at];

  // Another cell opened in this window: it ends.
  useEffect(() => { if (o && model && !mine) cancelWalk(); }, [model?.id, o?.item]);

  // Read, and again when its files change (another window, an agent, an undo).
  const seq = useRef(0);
  useEffect(() => {
    if (!mine) return;
    const n = ++seq.current;
    s.call("walkthrough.get", { item: o.item }).then((answer) => { if (n === seq.current) patchWalk({ answer }); }, (e: Error) => s.setError(e.message));
  }, [o?.item, mine, s.rev, model]);

  // ── What the view shows ──
  const taken = useRef(false);
  const anim = useRef(0);
  const before = useRef<{ v: Viewer; camera: ReturnType<Viewer["getCamera"]> }>(undefined);
  const shown = useRef("");
  useEffect(() => {
    const v = s.viewer.current;
    if (!mine || !v || !w || !step || !s.loaded || model.kind !== "assembly") return;
    if (before.current?.v !== v) before.current = { v, camera: v.getCamera() };
    const boxes = v.partBoxes(model.instances), views = model.exploded ?? [];
    const placed = placedAt(w.steps, at);
    const inside = (inst: string, ids: readonly string[]): boolean => { for (let id: string | undefined = inst; id; id = model.instances.find((i) => i.id === id)?.in) if (ids.includes(id)) return true; return false; };
    const whole = !step.parts.length && !placed.length;
    v.setWalk({
      roles: (inst) => (inside(inst, step.parts) ? "about" : whole || inside(inst, placed) ? "placed" : "faint"),
      box: walkthroughBox(model.instances, boxes, w.steps, views),
      onTaken: () => { taken.current = true; cancelWalk(); },
    });
    const pose = stepPose(model.instances, boxes, step, views);
    const key = `${w.id}/${step.id}`, still = matchMedia("(prefers-reduced-motion: reduce)").matches;
    // The same step drawn again (a change saved, the parts read again): at once, and the camera stays.
    glide(v, model.instances, pose, still || shown.current === key ? 0 : MOVE_MS, anim, () => { if (model.routes?.length) v.setRoutes(refitRoutes(model, model.routes, pose)); });
    const look = `${key}/${step.look?.join() ?? ""}`;
    if (shown.current === key && lastLook.current === look) v.aimAgain(still ? 0 : MOVE_MS);
    else v.aim(step.look, still ? 0 : MOVE_MS);
    lastLook.current = look;
    shown.current = key;
  }, [mine, w, step, at, model, s.loaded, s.dark]);
  const lastLook = useRef("");
  // Closed: the parts back where the assembly has them (unless something else moves them now), and the view the person had.
  const live = useRef(s);
  live.current = s;
  useEffect(() => () => {
    cancelAnimationFrame(anim.current);
    const b = before.current, m = live.current.model;
    if (!b || live.current.viewer.current !== b.v) return;
    b.v.setWalk(undefined);
    if (taken.current) return;
    b.v.setPose(undefined);
    if (m?.id !== walkItem.current) return;
    if (m?.routes?.length) b.v.setRoutes(refitRoutes(m, m.routes));
    b.v.setCamera(b.camera);
  }, []);
  const walkItem = useRef(o?.item);

  const go = (k: number) => { if (w) patchWalk({ step: Math.max(0, Math.min(w.steps.length - 1, k)) }); };
  const playing = mine && !!step && !o.editing;
  useWalkthroughKeys(playing, { stop: () => void cancelWalk(), steps: { back: () => go(at - 1), next: () => go(at + 1) }, win: () => s.viewer.current?.window });

  // ── Changing it ──
  // One after another; `p` as a function is made from the last answer, not from what was drawn when it was asked.
  const queue = useRef<Promise<unknown>>(Promise.resolve());
  /** Rejects when it isn't done, for a box that keeps its words then; the error line says it either way. */
  const tell = async (label: string, p: object | (() => object | undefined), then?: (id: string | undefined) => void): Promise<void> => {
    let no: { e: unknown } | undefined;
    const next = queue.current.then(() => s.run(label, () => send(typeof p === "function" ? p() : p, then).catch((e: unknown) => { no = { e }; throw e; })));
    queue.current = next;
    await next;
    if (no) throw no.e;
  };
  const set = (...a: Parameters<typeof tell>) => tell(...a).catch(() => undefined);
  const send = async (p: object | undefined, then?: (id: string | undefined) => void) => {
    if (!p) return;
    const n = ++seq.current;
    const r = await s.call("walkthrough.set", { item: o!.item, ...p } as never);
    if (n === seq.current && walkNow()?.item === o!.item) patchWalk({ answer: { walkthroughs: r.walkthroughs, ...(r.newer ? { newer: r.newer } : {}), text: r.text } });
    then?.(r.walkthrough?.walkthrough.id);
  };
  /** The step as the last answer has it. */
  const latest = (walk: string, id: string) => walkNow()?.answer?.walkthroughs.find((x) => x.walkthrough.id === walk)?.walkthrough.steps.find((x) => x.id === id);
  const edit = (d: WalkStepDraft | ((now: WalkStep) => WalkStepDraft)) => void save(d).catch(() => undefined);
  const save = async (d: WalkStepDraft | ((now: WalkStep) => WalkStepDraft)) => {
    if (!w || !step) return;
    const walk = w.id, id = step.id;
    await tell("Changing the step…", () => { const now = latest(walk, id); return now && { walkthrough: walk, edit: { step: id, ...(typeof d === "function" ? d(now) : d) } }; });
  };
  const toggle = (id: string) => edit((now) => (now.parts.includes(id) ? { withoutParts: [id] } : { withParts: [id] }));
  walkPart.toggle = mine && o.editing && step ? toggle : undefined;
  useEffect(() => () => { walkPart.toggle = undefined; }, []);

  if (!mine || !model) return null;
  const draft = () => void set("Drafting from the mates…", { draft: true }, (id) => patchWalk({ ...(id ? { id } : {}), step: 0, editing: false }));
  const make = () => void set("Making a walkthrough…", { title: `Walkthrough${all.length ? ` ${all.length + 1}` : ""}`, steps: [{}] }, (id) => patchWalk({ ...(id ? { id } : {}), step: 0, editing: true }));
  const others = <>{(o.answer?.broken ?? []).map((n) => <p key={n.id} className="nl-small level-fail" data-testid="walk-broken">{n.title} can't be read: what is stored is damaged. <button type="button" className="mini" onClick={() => void set("Removing…", { walkthrough: n.id, remove: true })}>Remove it (undo brings it back)</button></p>)}</>;
  const newer = o.answer?.newer?.length ? <p className="muted nl-small">{o.answer.newer.map((n) => n.title).join(", ")}: made by a newer Qixi. Update to see {o.answer.newer.length === 1 ? "it" : "them"}.</p> : null;
  if (!w) {
    return (
      <div className="nl-walk" data-testid="walk-form" role="group" aria-label="Walkthrough">
        <div className="nl-tool-row">
          <span className="nl-small"><b>Walkthrough</b></span>
          <span className="nl-small muted">{o.answer ? "Steps through this assembly in 3D: which part goes where, with your words." : "Reading…"}</span>
          {o.answer && <button type="button" className="primary" onClick={make}>New</button>}
          {o.answer && <button type="button" className="mini" title="First steps from the parts and how they are mated; proposed, for you to check" onClick={draft}>Draft from the mates</button>}
          <button type="button" className="mini nl-strength-close" onClick={() => cancelWalk()}>Close</button>
        </div>
        {newer}
        {others}
      </div>
    );
  }
  const issues = view.issues[at] ?? [];
  const name = (id: string) => model.instances.find((i) => i.id === id)?.alias ?? step?.was[id]?.alias ?? id;
  const proposed = proposedWords(w);
  const notes = (
    <>
      {others}
      {proposed && <p className="nl-small level-warn" data-testid="walk-proposed">{proposed} <button type="button" className="mini" title="You looked at it: it is no longer proposed" onClick={() => void set("Keeping it…", { walkthrough: w.id, keep: true })}>Keep</button></p>}
      {issues.length > 0 && step && (
        <p className="nl-small level-fail" data-testid="walk-issues">Changed since this step was written: {issues.map((i) => i.text).join(" ")} <button type="button" className="mini" title="The step is right for the parts as they are now; parts that are gone leave it" onClick={() => void set("Noting it…", { walkthrough: w.id, recheck: step.id })}>Still right</button></p>
      )}
    </>
  );
  const pick = all.length > 1 && (
    <select className="field-input nl-walk-pick" aria-label="Which walkthrough" value={w.id} onChange={(e) => patchWalk({ id: e.target.value, step: 0 })}>{all.map((x) => <option key={x.walkthrough.id} value={x.walkthrough.id}>{x.walkthrough.title}</option>)}</select>
  );
  if (!o.editing && step) {
    const credit = proposed ? "" : creditWords(w);
    return (
      <div className="nl-walk" data-testid="walk-form" data-step={at + 1}>
        <WalkthroughCard inRow title={w.title} step={at} steps={w.steps.length} words={step.text || step.title || step.bullets?.length ? step : { ...step, text: "No words for this step yet." }} credit={credit}
          onStep={go} onClose={() => void cancelWalk()} note={notes}
          actions={<>{proposed && <span className="badge level-warn">Proposed</span>}{issues.length > 0 && <span className="badge level-fail">Changed since</span>}{pick}<button type="button" className="mini" onClick={() => patchWalk({ editing: true })}>Edit</button></>} />
      </div>
    );
  }
  return <Editor key={w.id} w={w} step={step} at={at} notes={notes} pick={pick} unused={view.unused.map(name)} name={name} parts={model.instances.filter((i) => !i.in)} exploded={(model.exploded ?? []).map((x) => ({ id: x.id, title: x.title }))}
    go={go} edit={edit} save={save} toggle={toggle} set={set} tell={tell} lookNow={() => s.viewer.current?.lookNow()} make={make} draft={draft} say={(t) => s.setError(t)} />;
}

/** Move the parts there over `ms`, from where they are shown now. */
function glide(v: Viewer, instances: readonly { id: string; transform: Transform }[], to: Record<string, Transform>, ms: number, anim: { current: number }, done: () => void) {
  cancelAnimationFrame(anim.current);
  const from = new Map(instances.map((i) => [i.id, v.poseOf(i.id) ?? i.transform]));
  const t0 = performance.now();
  const frame = () => {
    const k = ms <= 0 ? 1 : Math.min(1, (performance.now() - t0) / ms), e = 1 - (1 - k) ** 3;
    if (k >= 1) { v.walkPose(to); return done(); }
    v.walkPose(Object.fromEntries(instances.map((i) => {
      const a = from.get(i.id)!.translate, b = (to[i.id] ?? i.transform).translate;
      return [i.id, { translate: a.map((x, n) => x + (b[n]! - x) * e) as Vec3, rotate: i.transform.rotate }];
    })));
    anim.current = requestAnimationFrame(frame);
  };
  frame();
}

/** A box that saves when it is left or on Enter; Esc puts back what was there. Refused: it keeps the words, and says why. */
function Words({ value, label, placeholder, long, onSave, say }: { value: string; label: string; placeholder?: string; long?: boolean; onSave(x: string): Promise<void>; say(t: string): void }) {
  const [text, setText] = useState(value);
  // Someone else's words come in only while nobody types here: what is being typed is never replaced.
  const box = useRef<HTMLInputElement & HTMLTextAreaElement>(null);
  useEffect(() => { if (!typed.current && (!box.current || box.current.ownerDocument.activeElement !== box.current)) setText(value); }, [value]);
  const skip = useRef(false);
  const typed = useRef(false);
  const answer = useAnswer();
  const save = async () => {
    if (answer.waiting) return;
    const t = text.trim(), esc = skip.current;
    skip.current = false;
    if (esc || !typed.current || t === value) { typed.current = false; answer.clear(); return setText(value); }
    const kept = await answer.send(() => onSave(t).catch((e: unknown) => {
      // Another step is shown by now, so this box is gone: the words are said instead.
      if (!box.current) say(`Not saved: “${t}”. ${plainError(e)}`);
      throw e;
    }));
    if (kept) { typed.current = false; setText(t); }
  };
  const props = {
    className: `field-input${long ? " nl-walk-text" : " nl-walk-line"}`, value: text, "aria-label": label, placeholder, readOnly: answer.waiting,
    onChange: (e: { target: { value: string } }) => { typed.current = true; setText(e.target.value); }, onBlur: () => void save(),
    onKeyDown: (e: React.KeyboardEvent<HTMLElement>) => {
      e.stopPropagation();
      if (e.key === "Escape") { skip.current = true; setText(value); e.currentTarget.blur(); }
      else if (e.key === "Enter" && !(long && e.shiftKey)) { e.preventDefault(); e.currentTarget.blur(); }
    },
  };
  return <>{long ? <textarea ref={box} rows={2} {...props} /> : <input ref={box} type="text" {...props} />}<Refused why={answer.why} /></>;
}

function Editor({ w, step, at, notes, pick, unused, name, parts, exploded, go, edit, save, toggle, set, tell, lookNow, make, draft, say }: {
  w: AssemblyWalkthrough; step: WalkStep | undefined; at: number; notes: React.ReactNode; pick: React.ReactNode; unused: string[]; name(id: string): string; parts: { id: string; alias: string }[]; exploded: { id: string; title: string }[];
  go(k: number): void; edit(d: WalkStepDraft | ((now: WalkStep) => WalkStepDraft)): void; save(d: WalkStepDraft): Promise<void>; tell(label: string, p: object): Promise<void>; toggle(id: string): void; set(label: string, p: object | (() => object | undefined), then?: (id: string | undefined) => void): Promise<unknown>; lookNow(): Vec3 | undefined; make(): void; draft(): void; say(t: string): void;
}) {
  const id = w.id;
  const [sure, setSure] = useState(false);
  const list = (ids: readonly string[], onToggle: (x: string) => void, what: string) => (
    <>
      {ids.map((x) => <button key={x} type="button" className="chip on" title={`Take ${name(x)} out`} onClick={() => onToggle(x)}>{name(x)}</button>)}
      {parts.some((p) => !ids.includes(p.id)) && (
        <select className="field-input" aria-label={what} value="" onChange={(e) => { if (e.target.value) onToggle(e.target.value); }}>
          <option value="">Add a part…</option>
          {parts.filter((p) => !ids.includes(p.id)).map((p) => <option key={p.id} value={p.id}>{p.alias}</option>)}
        </select>
      )}
    </>
  );
  const saveDistance = async (x: string) => {
    const n = Number(x.replace(",", "."));
    if (x && !(n > 0)) throw new Error("How far apart is a number of mm, above 0; empty is automatic");
    await save({ distance: x ? n : null });
  };
  const other = step?.direction && !WAYS.some(([, d]) => d && sameDir(d, step.direction)) ? step.direction : undefined;
  return (
    <div className="nl-walk" data-testid="walk-form" data-step={at + 1} role="group" aria-label="Edit the walkthrough">
      <div className="nl-tool-row">
        <span className="nl-small"><b>Walkthrough</b></span>
        {pick}
        <Words value={w.title} label="Title of the walkthrough" say={say} onSave={async (title) => { if (!title) throw new Error("A walkthrough needs a title"); await tell("Renaming…", { walkthrough: id, title }); }} />
        <button type="button" className="mini" onClick={make}>New</button>
        <button type="button" className="mini" title="First steps from the parts and how they are mated; proposed, for you to check" onClick={draft}>Draft from the mates</button>
        {sure
          ? <><button type="button" className="mini level-fail" onClick={() => { setSure(false); void set("Removing…", { walkthrough: id, remove: true }, () => go(0)); }}>Remove it (undo brings it back)</button><button type="button" className="mini" onClick={() => setSure(false)}>Leave it</button></>
          : <button type="button" className="mini" onClick={() => setSure(true)}>Remove…</button>}
        <button type="button" className="primary nl-strength-close" disabled={!step} onClick={() => patchWalk({ editing: false })}>Play</button>
        <button type="button" className="mini" onClick={() => cancelWalk()}>Close</button>
      </div>
      <div className="nl-tool-row">
        <span className="nl-small" role="status">{step ? `Step ${at + 1} of ${w.steps.length}` : "No steps yet"}</span>
        <button type="button" className="mini" disabled={at === 0} onClick={() => go(at - 1)}>Back</button>
        <button type="button" className="mini" disabled={at >= w.steps.length - 1} onClick={() => go(at + 1)}>Next</button>
        <button type="button" className="mini" onClick={() => void set("Adding a step…", { walkthrough: id, add: { at: step ? at + 2 : 1 } }, () => patchWalk({ step: step ? at + 1 : 0 }))}>Add a step</button>
        {step && <button type="button" className="mini" disabled={at === 0} onClick={() => void set("Moving the step…", { walkthrough: id, move: { step: step.id, to: at } }, () => patchWalk({ step: at - 1 }))}>Move earlier</button>}
        {step && <button type="button" className="mini" disabled={at >= w.steps.length - 1} onClick={() => void set("Moving the step…", { walkthrough: id, move: { step: step.id, to: at + 2 } }, () => patchWalk({ step: at + 1 }))}>Move later</button>}
        {step && <button type="button" className="mini" onClick={() => void set("Removing the step…", { walkthrough: id, drop: step.id }, () => patchWalk({ step: Math.max(0, at - 1) }))}>Remove step</button>}
        {unused.length > 0 && <span className="nl-small muted" data-testid="walk-unused">In no step: {unused.join(", ")}</span>}
      </div>
      {step && (
        <>
          <div className="nl-tool-row">
            <Words key={`t-${step.id}`} value={step.title ?? ""} label="Title of the step" placeholder="Title" say={say} onSave={(title) => save({ title: title || null })} />
            <Words key={`x-${step.id}`} long value={step.text} label="What the step says" placeholder="What to do or see in this step" say={say} onSave={(text) => save({ text })} />
          </div>
          <div className="nl-tool-row" data-testid="walk-parts">
            <span className="nl-small" title="Click parts in the 3D view to put them in or take them out">About</span>
            {!step.parts.length && <span className="nl-small muted">the whole assembly; click parts in the view, or</span>}
            {list(step.parts, toggle, "Add a part the step is about")}
          </div>
          <div className="nl-tool-row">
            <span className="nl-small">In place already</span>
            <button type="button" className={`chip${step.placed ? "" : " on"}`} aria-pressed={!step.placed} onClick={() => edit({ placed: step.placed ? null : placedAt(w.steps, at) })}>As the steps before</button>
            {step.placed && list(step.placed, (x) => edit((now) => { const p = now.placed ?? []; return { placed: p.includes(x) ? p.filter((y) => y !== x) : [...p, x] }; }), "Add a part in place already")}
          </div>
          <div className="nl-tool-row">
            <span className="nl-small">Shown</span>
            {([["together", "Together"], ["apart", "Apart"], ["exploded", "Exploded"]] as const).map(([k, t]) => {
              const no = k === "apart" && !step.parts.length ? "Say first which parts the step is about" : k === "exploded" && !exploded.length ? "The assembly has no exploded view yet (Shift+E makes one)" : undefined;
              return <button key={k} type="button" className={`chip${step.state === k ? " on" : ""}`} aria-pressed={step.state === k} disabled={!!no} title={no} onClick={() => edit({ state: k })}>{t}</button>;
            })}
            {step.state === "apart" && (
              <>
                <select className="field-input" aria-label="Which way they are apart" value={other ? "other" : WAYS.find(([, d]) => sameDir(d, step.direction))![0]} onChange={(e) => { const d = WAYS.find(([t]) => t === e.target.value); if (d) edit({ direction: d[1] }); }}>
                  {WAYS.map(([t]) => <option key={t} value={t}>{t}</option>)}
                  {other && <option value="other">({other.map((x) => +x.toFixed(2)).join(", ")})</option>}
                </select>
                <span className="nl-walk-far"><Words key={`d-${step.id}`} value={step.distance?.toString() ?? ""} label="How far apart (mm)" placeholder="automatic" say={say} onSave={saveDistance} /></span><span className="nl-small">mm</span>
              </>
            )}
            {step.state === "exploded" && exploded.length > 1 && <select className="field-input" aria-label="Which exploded view" value={step.exploded} onChange={(e) => edit({ exploded: e.target.value })}>{exploded.map((x) => <option key={x.id} value={x.id}>{x.title}</option>)}</select>}
            <span className="nl-small">Angle</span>
            <button type="button" className="mini" title="Turn the view as the step should be seen, then press this. The whole assembly is always in view" onClick={() => { const look = lookNow(); if (look) edit({ look }); }}>{step.look ? "Use the angle now instead" : "Use the angle now"}</button>
            {step.look ? <button type="button" className="mini" onClick={() => edit({ look: null })}>Any angle</button> : <span className="nl-small muted">stays as it is</span>}
          </div>
        </>
      )}
      {notes}
    </div>
  );
}
