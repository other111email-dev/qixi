/**
 * Corners outside Measure (batch 18 item 5, Niulang D0137). Ben, 2026-11-28: "i'm still having trouble selecting a
 * vertex corner point", then "ok i can do it in measure, couldn't do it outside measure". In every pick mode a point
 * within the snap radius of a corner (the dot on hover, Measure's `seen` check: hidden corners aren't picked) is the
 * corner: a click selects it and opens its card, Shift+click adds it to the selection with faces and edges. Corners
 * only; edge middles and hole centres stay Measure's.
 *
 * A corner's name: once named it is a ref like a face's (a point ref on the faces that meet there, server
 * `ref.name` with `corner`, so it holds through rebuilds); until then it is named after its first named face,
 * "Top › corner 2" (core `cornerName`). J with corners selected mates them (point to point, a corner on a face,
 * on an axis); an unnamed corner is named first, as a mate end is always a named ref (Niulang D0003).
 */
import { cornerName, type Corner, type NamedRef } from "@niulang/core";
import { askInChat, CardShell } from "./cards.tsx";
import { measureFrom, shapeOf } from "./tools.tsx";
import { type Card, type PickedCorner, useNiulang } from "./state.tsx";
import type { Hit, Viewer } from "@qixi/view3d/viewer";

type S = ReturnType<typeof useNiulang>;
const xyz = (p: readonly number[]) => p.map((x) => (Math.abs(x) < 5e-5 ? 0 : x).toFixed(2)).join(", ");

/** A corner's name: its ref's, else after its first named face. */
export function cornerLabel(v: Viewer, body: string, c: Corner): { name: string; ref?: NamedRef } {
  const ref = v.cornerRefAt(body, c.at);
  if (ref) return { name: ref.name, ref };
  return { name: cornerName(c, v.cornersOf(body), (f) => v.refOfFace(body, f)?.name) };
}

/** A click on a corner (no tool on): select it (Shift: add or take out) and open its card. */
export function cornerClick(s: S, hit: Extract<Hit, { kind: "vertex" }>, shift: boolean, at: { x: number; y: number }): void {
  const v = s.viewer.current;
  if (!v || hit.what !== "corner" || !hit.corner) return;
  const c: PickedCorner = { body: hit.body, at: hit.at, corner: hit.corner, name: cornerLabel(v, hit.body, hit.corner).name };
  const same = (x: PickedCorner) => x.body === c.body && x.corner.at.every((k, i) => Math.abs(k - c.corner.at[i]!) < 1e-6);
  if (shift) s.setCorners((cs) => (cs.some(same) ? cs.filter((x) => !same(x)) : [...cs, c]));
  else {
    s.setCorners([c]);
    s.setPicked(undefined);
    s.setFocusRef(undefined);
  }
  s.setCard({ kind: "corner", body: hit.body, local: hit.corner.at, at: hit.at, ...at });
}

/** Name a corner (its ref), or give back the one it has. */
async function cornerRef(s: S, c: PickedCorner, name?: string): Promise<NamedRef> {
  const v = s.viewer.current!;
  const has = v.cornerRefAt(c.body, c.corner.at);
  if (has && !name) return has;
  const spec = v.bodySpec(c.body);
  if (!spec) throw new Error("That corner's body isn't shown any more");
  return s.call("ref.name", { body: spec.view.body.id, name: name ?? c.name, role: "other", faces: c.corner.faces, corner: c.corner.at, ...shapeOf(spec) });
}

/**
 * J with corners selected (batch 18 item 5): a mate proposal between the first two things selected on two parts,
 * the corners first, then a named face picked beside them. Unnamed corners are named on the way. False when the
 * selection has no two such ends (J then draws an arrow, as before).
 */
export function mateFromSelection(s: S): boolean {
  const v = s.viewer.current;
  const model = s.model;
  if (!v || model?.kind !== "assembly" || !s.corners.length) return false;
  type End = { instance: string; corner?: PickedCorner; ref?: string };
  const ends: End[] = s.corners.map((c) => ({ instance: v.bodySpec(c.body)?.instance ?? "", corner: c }));
  if (s.picked?.faces.length) {
    const r = v.refOfFace(s.picked.body, s.picked.faces[0]!);
    const inst = v.bodySpec(s.picked.body)?.instance;
    if (r && inst) ends.push({ instance: inst, ref: r.id });
  }
  const a = ends[0]!, b = ends.find((e) => e.instance && e.instance !== a.instance);
  if (!a.instance || !b) {
    s.setError("Select a corner on each of two parts (Shift+click the second), or a corner and a named face, then J");
    return true;
  }
  void s.run("Mating the corners…", async () => {
    const refOf = async (e: End) => (e.corner ? `ref:${(await cornerRef(s, e.corner)).id}` : `ref:${e.ref!}`);
    const from = { instance: a.instance, ref: await refOf(a) }, to = { instance: b.instance, ref: await refOf(b) };
    await s.reload(model.id);
    const p = await s.call("mate.propose", { assembly: model.id, from, to });
    s.mate.setDraft({ proposal: p, reading: 0, mate: p.mate });
    // The proposal (readings, Keep / Drop) is in the item's card, as for a drawn arrow: show it in place of the corner card.
    s.setCard({ kind: "item" });
  });
  return true;
}

/** A corner's card (in the top-right corner like the others): its name, where it is, what meets there. */
export function CornerCard({ c, host, onClose }: { c: Extract<Card, { kind: "corner" }>; host: HTMLElement | null; onClose(): void }) {
  const s = useNiulang();
  const v = s.viewer.current;
  const spec = v?.bodySpec(c.body);
  const corner = v?.cornersOf(c.body).find((x) => x.at.every((k, i) => Math.abs(k - c.local[i]!) < 1e-6));
  if (!v || !spec || !corner) return null;
  const { name, ref } = cornerLabel(v, c.body, corner);
  const picked: PickedCorner = { body: c.body, at: c.at, corner, name };
  const asm = s.model?.kind === "assembly";
  const face = (f: number) => {
    const r = v.refOfFace(c.body, f);
    return <button key={f} type="button" className="link" onClick={() => s.setCard({ kind: "face", body: c.body, face: f, x: c.x, y: c.y })}>{r?.name ?? `face ${f}`}</button>;
  };
  const edge = (e: number) => <button key={e} type="button" className="link" onClick={() => s.setCard({ kind: "edge", body: c.body, edge: e, x: c.x, y: c.y })}>edge {e}</button>;
  const join = (xs: React.ReactNode[]) => xs.flatMap((x, i) => (i ? [<span key={`s${i}`} className="muted"> · </span>, x] : [x]));
  const words = [`In the part: (${xyz(corner.at)}) mm`, ...(asm ? [`In the assembly: (${xyz(c.at)}) mm`] : [])];
  const more = s.corners.length > 1 ? `${s.corners.length} corners selected` : undefined;
  const rename = (n: string) => void s.run("Naming…", async () => {
    if (ref) await s.call("ref.rename", { ref: ref.id, name: n });
    else await cornerRef(s, picked, n);
    await s.reload(s.model!.id);
  });
  return (
    <CardShell testid="corner-card" type={`Corner · ${spec.view.body.title}`} host={host} onClose={onClose}
      title={<CornerName name={name} named={!!ref} onRename={rename} />}
      lines={words}
      status={[more && <span key="more">{more}{asm ? " (J mates them)" : ""}</span>]}
      ask={{ label: "Ask about this corner", run: () => void askInChat(s, `the corner ${name} of ${spec.view.body.title}`, [...words, `where faces ${corner.faces.map((f) => v.refOfFace(c.body, f)?.name ?? `face ${f}`).join(", ")} meet`]) }}
      footer={[{ key: "history", label: "History", body: <p className="muted nl-small">{ref ? `Named by ${ref.provenance?.by ?? "?"}: a point on its ${corner.faces.length} faces, so it holds through rebuilds.` : "Not named yet: its name comes from its first named face. Rename gives it its own (and J names it when it's mated)."}</p> }]}>
      <div className="info-line" data-testid="corner-faces"><span className="muted">Faces </span>{join(corner.faces.map(face))}</div>
      <div className="info-line" data-testid="corner-edges"><span className="muted">Edges </span>{join(corner.edges.map(edge))}</div>
      <div className="info-line">
        <button type="button" className="mini" data-testid="corner-measure" onClick={() => { onClose(); measureFrom(s, { kind: "vertex", body: c.body, at: c.at, what: "corner", corner }); }}>Measure from here</button>
      </div>
    </CardShell>
  );
}

/** The corner's name with Rename (a corner with no ref of its own yet: Rename names it). */
function CornerName({ name, named, onRename }: { name: string; named: boolean; onRename(n: string): void }) {
  return (
    <span className="nl-ref" data-testid="corner-name">
      {name}
      {!named && <span className="muted nl-small"> (not named yet)</span>}
      {" "}<button type="button" className="mini" onClick={() => { const n = window.prompt(`Name for ${name}`, name); if (n?.trim() && (n.trim() !== name || !named)) onRename(n.trim()); }}>Rename</button>
    </span>
  );
}

