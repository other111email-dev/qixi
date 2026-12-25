/**
 * Cards at the click (batch 16 item 16, Niulang D0109), replacing the Details window: click a face, an edge or a
 * hole in 3D and its card opens in the view's top-right corner (D0126; was beside the pointer); click empty space (or the item's name in Items) for the item's
 * card; open a feature in Items for its card. As Zhinü's part and net cards (apps/zhinu/web/src/InfoPanel.tsx,
 * Zhinü D0210, D0352): essentials first, one status line only when something needs saying, **Ask about this …** as
 * the one main button (offline it answers from code), quiet folds in the footer. No tool buttons: Fillet, Measure,
 * Push/pull … are tools with keys in the strip under the view (Niulang D0103, D0104). The look is the shared
 * `.panel.info` card of @qixi/ui (style.css "Compact info panel"), plus `.nl-card` for placing it in the view.
 *
 * Joined at the batch-16 merge: scissors-clash's `<ClashSection />` after `<MatesSection />` in ItemCard (its
 * "✕ Clash: …" line is in `problems()`, from the report held in the app state).
 *
 * Only the basics (Qixi Q0047, batch 38 b9; Ben, 2026-12-15: "i want keep it simple and display only most basic info.
 * we have wiki for knowledge, so doesn't need be shown in those cards"): no History or Knowledge folds; one plain
 * **Knowledge** link opens the thing's page in the Knowledge wiki (Q0043): a feature's, a named face's, else the
 * cell's Home. Its design intent, facts, reasons and history are there.
 */
import { type ReactNode, useEffect, useMemo, useRef, useState } from "react";
import type { FitFinding, NamedRef } from "@niulang/core";
import { lazyPanel, typingIn } from "@qixi/workbench";
import { chatStore } from "./chat.ts";
import { edgeWords, faceWords } from "./card-words.ts";
import { FeatureDetails } from "./features-panel.tsx";
import { pickWanted, useFeatureForms } from "./feature-tools.tsx";
import { openKnowledge } from "./knowledge-open.ts";
import { ClashSection } from "./clash-panel.tsx";
import { lensProblems, useLens } from "./review-lens.tsx";
import { CornerCard } from "./corners.tsx";
import { DrawSection } from "./draw-model.tsx";
import { MatesSection } from "./mates-panel.tsx";
import { MeasurementsSection, toolState, useTools } from "./tools.tsx";
import { MassLine } from "./outputs-ui.tsx";
import { type Card, useNiulang } from "./state.tsx";
import { typeNameOf } from "./type-names.ts";
import { ColourRow } from "./colour-ui.tsx";
import { pickedFinding } from "./make-open.ts";
import { StrengthLink, useStrength } from "./strength-open.tsx";
import { useWalk, WalkthroughLink } from "./walkthrough-open.tsx";
import { MotionLink, useMotion } from "./motion-open.tsx";

/** Its code loads when a part's card first shows it. */
const MakeSection = lazyPanel(() => import("./make-panel.tsx"), "MakeSection", null);

type S = ReturnType<typeof useNiulang>;
const LEVEL_ICON: Record<FitFinding["level"], string> = { ok: "✓", warn: "!", fail: "✕" };
const ROLES: NamedRef["role"][] = ["mount", "clearance-face", "cutout", "datum", "other"];
const dotted = (xs: ReactNode[]) => xs.filter(Boolean).flatMap((x, i) => (i ? [<span key={`d${i}`} className="muted"> · </span>, x] : [x]));

// ── Ask about this ──────────────────────────────────────────────────────────

/**
 * Ask about this face / edge / item: with a model, the words go into the chat's box for the person's question (as
 * Zhinü's Ask about R1); without one, the chat answers at once with what plain code knows (the card's words), as
 * Zhinü's /why does (hard rule 1).
 */
export async function askInChat(s: S, subject: string, known: string[]) {
  window.dispatchEvent(new CustomEvent("niulang-panel", { detail: "chat" }));
  const st = await s.client.call("chat.status", {}).catch(() => undefined);
  const cfg = st?.config;
  const ready = !!cfg && (!!cfg.model || cfg.provider !== "openai-compatible");
  if (!ready) {
    chatStore.set([...chatStore.items, { kind: "info", text: [`**${subject}** (no model chosen, so this is what Niulang knows without one):`, ...known.map((k) => `- ${k}`)].join("\n") }]);
    return;
  }
  requestAnimationFrame(() => requestAnimationFrame(() => {
    const box = document.querySelector<HTMLTextAreaElement>(".chat-input textarea");
    if (!box) return;
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")?.set?.call(box, `About ${subject} (${known.join("; ")}): `);
    box.dispatchEvent(new Event("input", { bubbles: true }));
    box.focus();
  }));
}

// ── The shell ───────────────────────────────────────────────────────────────

/**
 * Where a card goes: docked in the view's top-right corner, out of the way (Niulang D0126, amending D0109's "beside
 * the pointer"; Ben, 2026-11-28: "can you put the card in upper right corner so out of the way? right now it blocks
 * view"). Every card (face, edge, hole, item, feature) sits there; the click point is kept in the card state only
 * for moving from one card to the next.
 */
function placeStyle(host: HTMLElement | null): React.CSSProperties {
  const w = host?.clientWidth ?? 800, h = host?.clientHeight ?? 600;
  const width = Math.min(320, w - 16);
  return { right: 8, top: 8, width, maxHeight: h - 16 };
}

interface ShellProps {
  testid: string;
  type: string;
  title: ReactNode;
  lines?: ReactNode[];
  status?: ReactNode[];
  ask?: { label: string; run(): void };
  footer?: { key: string; label: string; body: ReactNode }[];
  /** The Knowledge link (Qixi Q0047): opens its page in the Knowledge wiki. */
  knowledge?: () => void;
  children?: ReactNode;
  host: HTMLElement | null;
  onClose(): void;
}

export function CardShell({ testid, type, title, lines = [], status = [], ask, footer = [], knowledge, children, host, onClose }: ShellProps) {
  const [open, setOpen] = useState<string>();
  return (
    <aside className="panel info nl-card" data-testid={testid} style={placeStyle(host)} aria-label={`${type} card`} onPointerDown={(e) => e.stopPropagation()}>
      <button type="button" className="close" onClick={onClose} aria-label="Close">×</button>
      <div className="muted nl-small nl-card-type">{type}</div>
      <div className="info-head"><h2 data-testid="card-title">{title}</h2></div>
      {lines.filter(Boolean).map((l, i) => <div key={i} className="muted info-line">{l}</div>)}
      {status.some(Boolean) && <div className="info-line info-status" role="status" data-testid="card-status">{dotted(status)}</div>}
      {children}
      {ask && (
        <div className="info-sections">
          <button type="button" className="primary" onClick={ask.run}>{ask.label}</button>
        </div>
      )}
      {(footer.length > 0 || knowledge) && (
        <div className="info-line info-footer">
          {dotted([
            ...footer.map((f) => <button key={f.key} type="button" className="link" aria-pressed={open === f.key} aria-expanded={open === f.key} onClick={() => setOpen((o) => (o === f.key ? undefined : f.key))}>{f.label}</button>),
            knowledge && <button key="knowledge" type="button" className="link" data-testid="card-knowledge" onClick={knowledge} title="What's known about it: its page in the Knowledge wiki (design intent, reasons, measurements, notes, history)">Knowledge</button>,
          ])}
        </div>
      )}
      {footer.filter((f) => f.key === open).map((f) => <div key={f.key} className="nl-card-fold" data-testid={`card-${f.key}`}>{f.body}</div>)}
    </aside>
  );
}

// ── Which card ───────────────────────────────────────────────────────────────

/** The card in the 3D view: what was clicked, else the open feature's. Esc closes it. */
export function ViewCards({ host }: { host: React.RefObject<HTMLDivElement | null> }) {
  const s = useNiulang();
  const { card } = s;
  const live = useRef(s);
  live.current = s;
  // While a strength simulation is set up or shown, a click picks what it holds or loads (Niulang 0251). As with a form
  // waiting for a click (below), the cards step aside: the one that was open, back when it closes, and those a click in
  // the view would open. A card asked for meanwhile (the part's name, a feature in Items) shows.
  const strength = !!useStrength(), motion = !!useMotion(), walking = !!useWalk(); // Motion and a walkthrough too: their rows and the moving parts need the room
  const simulating = strength || motion || walking;
  const was = useRef<{ on: boolean; card?: Card; feature?: string }>({ on: false });
  if (simulating !== was.current.on) was.current = simulating ? { on: true, card, feature: s.feature } : { on: false };
  const picking = card?.kind === "face" || card?.kind === "edge" || card?.kind === "corner" || card?.kind === "hole";
  const aside = simulating && (card ? (strength && picking) || card === was.current.card : s.feature === was.current.feature);
  const asideNow = useRef(aside);
  asideNow.current = aside;
  useEffect(() => {
    const on = (e: KeyboardEvent) => {
      // Esc that closed the strength simulation leaves the card it brings back.
      if (e.key !== "Escape" || e.defaultPrevented || asideNow.current || typingIn(e.target) || toolState().tool) return;
      const x = live.current;
      if (x.card) { x.setCard(undefined); return; }
      if (x.feature) x.setFeature(undefined);
    };
    window.addEventListener("keydown", on);
    return () => window.removeEventListener("keydown", on);
  }, []);
  // A drawing read into features (Draw to model) waits for Keep in the item's card: open it.
  const drafting = !!s.draw.draft;
  useEffect(() => { if (drafting && !live.current.card) live.current.setCard({ kind: "item" }); }, [drafting]);
  // A form waiting for a click in the view (its mirror plane or axis, Niulang 0240): the card steps aside, and is back after.
  const form = useFeatureForms().form;
  if (!s.model || aside || (form && pickWanted({ form }))) return null;
  const close = () => s.setCard(undefined);
  const el = host.current;
  if (card?.kind === "face") return <FaceCard key={`${card.body}/${card.face}`} c={card} host={el} onClose={close} />;
  if (card?.kind === "edge") return <EdgeCard key={`${card.body}/${card.edge}`} c={card} host={el} onClose={close} />;
  if (card?.kind === "corner") return <CornerCard key={`${card.body}/${card.local.join(",")}`} c={card} host={el} onClose={close} />;
  if (card?.kind === "hole") return <HoleCard c={card} host={el} onClose={close} />;
  if (card?.kind === "ref") return <RefCard key={card.ref} refId={card.ref} host={el} onClose={close} />;
  if (card?.kind === "item") return <ItemCard host={el} onClose={close} />;
  if (s.openFeature) return <FeatureCard host={el} onClose={() => s.setFeature(undefined)} />;
  return null;
}

/** A problem with the open item in one line on the 3D view ("doesn't fit"), so no card is needed to notice it. */
export function ViewProblem() {
  const s = useNiulang();
  useLens(); // an agent's clash answer arrives after the item opens
  const lines = problems(s);
  if (!lines.length || s.card?.kind === "item") return null;
  return (
    <button type="button" className="nl-problem link" data-testid="view-problem" onClick={() => s.setCard({ kind: "item" })} title="Open the cell's card">
      {lines.join(" · ")}
    </button>
  );
}

/** What's wrong with the open item, in short lines: fit, and the last clash check (scissors-clash, D0090). */
function problems(s: S): string[] {
  const out: string[] = [];
  const fails = s.fit?.findings.filter((f) => f.level === "fail").length ?? 0;
  if (s.fit && !s.fit.ok) out.push(`✕ Doesn't fit: ${fails} problem${fails === 1 ? "" : "s"}`);
  const clashes = s.model?.kind === "assembly" && s.clash?.assembly === s.model.id ? s.clash.clashes : [];
  if (clashes.length === 1) out.push(`✕ Clash: ${clashes[0]!.aAlias} and ${clashes[0]!.bAlias}`);
  else if (clashes.length > 1) out.push(`✕ ${clashes.length} clashes`);
  // An agent's last clash check or sweep on this assembly, while it holds (the review lens, Niulang D0193).
  if (!clashes.length) out.push(...lensProblems(s));
  return out;
}

// ── What uses a ref ─────────────────────────────────────────────────────────

/** Features, mates, interfaces and facts that use a ref, as "Slot (pocket)". */
export function usersOfRef(s: S, refId: string, bodyKey?: string): { id: string; words: string; feature?: string }[] {
  const out: { id: string; words: string; feature?: string }[] = [];
  for (const t of Object.values(s.trees)) for (const f of t.features) {
    if (f.uses.some((u) => u.refs.includes(refId)) || ((f.feature.feature === "fillet" || f.feature.feature === "chamfer") && f.feature.edges.some((e) => ("between" in e ? e.between.includes(refId) : e.of === refId))) || (f.feature.feature === "direct" && f.feature.faces.includes(refId)) || ((f.feature.feature === "pad" || f.feature.feature === "pocket") && f.sketch?.support?.kind === "face" && f.sketch.support.ref === refId)) {
      out.push({ id: f.feature.id, words: `${f.feature.title} (${typeNameOf(t, f.feature.id) ?? f.feature.feature})`, feature: f.feature.id });
    }
  }
  const body = s.bodies.find((b) => (bodyKey ? b.key === bodyKey : b.view.refs.some((r) => r.id === refId)));
  for (const u of body?.view.refUsers?.[refId] ?? []) if (!out.some((o) => o.id === u.id) && u.kind !== "feature") out.push({ id: u.id, words: `${u.title ?? u.id} (${u.kind})` });
  return out;
}

function UsedBy({ users }: { users: { id: string; words: string; feature?: string }[] }) {
  const s = useNiulang();
  if (!users.length) return <div className="muted info-line" data-testid="card-used-by">Used by nothing yet</div>;
  return (
    <div className="info-line" data-testid="card-used-by">
      <span className="muted">Used by </span>
      {dotted(users.map((u) => (u.feature ? <button key={u.id} type="button" className="link" onClick={() => { s.setCard(undefined); s.setFeature(u.feature); }}>{u.words}</button> : <span key={u.id}>{u.words}</span>)))}
    </div>
  );
}

/** Open the open cell's Knowledge wiki on a page (Qixi Q0047): `page` a subject key (`feature:<id>`, `face:<ref id>`), none for Home. */
function wikiOpener(s: S, page?: string): (() => void) | undefined {
  const dir = s.items.find((i) => i.id === s.model?.id)?.dir;
  return dir ? () => openKnowledge({ dir, ...(page ? { page } : {}) }) : undefined;
}

// ── Face ────────────────────────────────────────────────────────────────────

/** A ref a feature made that now covers several faces: split by a later feature (D0032). */
const madeByFeature = (r: NamedRef) => (r.about ?? []).some((a) => typeof a.subject === "string" && a.subject.startsWith("feature:"));

function FaceCard({ c, host, onClose }: { c: Extract<Card, { kind: "face" }>; host: HTMLElement | null; onClose(): void }) {
  const s = useNiulang();
  const v = s.viewer.current;
  const fit = v?.faceFit(c.body, c.face);
  const ref = v?.refOfFace(c.body, c.face);
  const spec = v?.bodySpec(c.body);
  const pieces = ref && v ? v.facesOfRefOn(c.body, ref.id) : [];
  const split = !!ref && madeByFeature(ref) && pieces.length > 1;
  const others = (spec?.view.refs ?? []).filter((r) => r !== ref && !r.lost && v?.facesOfRefOn(c.body, r.id).includes(c.face));
  const group = s.picked && s.picked.body === c.body && s.picked.faces.length > 1 && s.picked.faces.includes(c.face) ? s.picked.faces : undefined;
  const words = fit ? faceWords(fit) : `Face ${c.face}`;
  const users = ref ? usersOfRef(s, ref.id, c.body) : [];
  const model = s.model!;
  const reload = () => s.reload(model.id);
  const title = ref ? ref.name : `Face ${c.face}`;
  return (
    <CardShell testid="face-card" type={`Face${spec ? ` · ${spec.view.body.title}` : ""}`} host={host} onClose={onClose}
      title={ref ? <RefName r={ref} onRename={(name) => void s.run("Renaming…", async () => { await s.call("ref.rename", { ref: ref.id, name }); await reload(); })} /> : title}
      lines={[words, ref && ref.role !== "other" ? `Role: ${ref.role}` : undefined]}
      status={[
        split && <span key="split">Split into {pieces.length} pieces</span>,
        others.length > 0 && <span key="shared">Also named {others.map((o) => o.name).join(", ")}</span>,
        group && <span key="group">{group.length} faces picked</span>,
      ]}
      ask={{ label: "Ask about this face", run: () => void askInChat(s, ref ? `the face ${ref.name}` : `face ${c.face} of ${spec?.view.body.title ?? "the body"}`, [words, ...(split ? [`split into ${pieces.length} pieces`] : []), `used by ${users.map((u) => u.words).join(", ") || "nothing"}`]) }}
      footer={split ? [{ key: "pieces", label: `Pieces ${pieces.length}`, body: <Pieces body={c.body} faces={pieces} name={ref!.name} on={c.face} /> }] : []}
      knowledge={wikiOpener(s, ref ? `face:${ref.id}` : undefined)}>
      <div data-testid="picked">
        {ref && <UsedBy users={users} />}
        {/* What's on its other side across an interface (an assembly; Look's one job before Niulang D0127). */}
        {ref && s.across?.subject === `ref:${ref.id}` && <div className="nl-across" data-testid="across"><h3>Other side</h3><p>{s.across.text}</p></div>}
        {/* Name… only for grouping several faces, a face with no name, or one piece of a split face (Niulang D0104). */}
        {(group || !ref || split) && (
          <NameForm label={group ? `Name these ${group.length} faces…` : split ? "Name this piece…" : "Name…"} onName={(name, role) => void s.run("Naming…", async () => {
            await s.call("ref.name", { body: spec!.view.body.id, name, role, faces: group ?? [c.face] });
            s.setPicked(undefined);
            await reload();
          })} />
        )}
      </div>
    </CardShell>
  );
}

/** A split face's pieces: each opens its own card (and can be named), the old name stays for all of them. */
function Pieces({ body, faces, name, on }: { body: string; faces: number[]; name: string; on: number }) {
  const s = useNiulang();
  const v = s.viewer.current;
  return (
    <div className="nl-pieces">
      <p className="muted nl-small">“{name}” stands for all of them; name a piece to tell it apart.</p>
      {faces.map((f, i) => {
        const fit = v?.faceFit(body, f);
        return (
          <button key={f} type="button" className={`row${f === on ? " on" : ""}`} data-testid="piece" onClick={() => { const c = s.card; s.setCard({ kind: "face", body, face: f, x: c && "x" in c ? c.x : 40, y: c && "y" in c ? c.y : 40 }); }}>
            Piece {i + 1}<div className="muted nl-small">{fit ? faceWords(fit) : `face ${f}`}</div>
          </button>
        );
      })}
    </div>
  );
}

// ── Edge ────────────────────────────────────────────────────────────────────

function EdgeCard({ c, host, onClose }: { c: Extract<Card, { kind: "edge" }>; host: HTMLElement | null; onClose(): void }) {
  const s = useNiulang();
  const kept = useTools().kept;
  const v = s.viewer.current;
  const e = v?.edgeOf(c.body, c.edge);
  const spec = v?.bodySpec(c.body);
  if (!e || !v) return null;
  const [fa, fb] = e.faces;
  const [ra, rb] = [v.refOfFace(c.body, fa), v.refOfFace(c.body, fb)];
  const words = edgeWords(e, v.faceFit(c.body, fa), v.faceFit(c.body, fb));
  const name = `Edge: ${ra?.name ?? `face ${fa}`} | ${rb?.name ?? `face ${fb}`}`;
  // Fillets and chamfers on it (between its two faces, or around either), and measurements of it.
  const users: { id: string; words: string; feature?: string }[] = [];
  for (const t of Object.values(s.trees)) for (const f of t.features) {
    const x = f.feature;
    if ((x.feature === "fillet" || x.feature === "chamfer") && ra && rb && x.edges.some((p) => ("between" in p ? p.between.includes(ra.id) && p.between.includes(rb.id) : p.of === ra.id || p.of === rb.id))) users.push({ id: x.id, words: `${x.title} (${typeNameOf(t, x.id) ?? x.feature})`, feature: x.id });
  }
  for (const k of kept) {
    if (ra && rb && k.between.some((w) => w.includes(ra.name) && w.includes(rb.name))) users.push({ id: k.id, words: `${k.text} (measurement)` });
  }
  const face = (f: number, r?: NamedRef) => <button key={f} type="button" className="link" onClick={() => s.setCard({ kind: "face", body: c.body, face: f, x: c.x, y: c.y })}>{r?.name ?? `face ${f}`}</button>;
  return (
    <CardShell testid="edge-card" type={`Edge${spec ? ` · ${spec.view.body.title}` : ""}`} host={host} onClose={onClose}
      title={name}
      lines={[words, <span key="between">Between {face(fa, ra)} and {face(fb, rb)}</span>]}
      ask={{ label: "Ask about this edge", run: () => void askInChat(s, `the edge between ${ra?.name ?? `face ${fa}`} and ${rb?.name ?? `face ${fb}`}`, [words, `used by ${users.map((u) => u.words).join(", ") || "nothing"}`]) }}
      knowledge={wikiOpener(s)}>
      <UsedBy users={users} />
      {/* Rename from the edge card (batch 17 item 4, Niulang D0120): its name is its two faces' names, so each face's
          name is renamed (or a face with none named) right here. */}
      <div className="nl-edge-names" data-testid="edge-names">
        {([[fa, ra], [fb, rb]] as const).map(([f, r]) => (
          <div key={f} className="nl-small">
            {r ? <RefName r={r} onRename={(name) => void s.run("Renaming…", async () => { await s.call("ref.rename", { ref: r.id, name }); await s.reload(s.model!.id); })} />
              : <NameForm label={`Name face ${f}…`} onName={(name, role) => void s.run("Naming…", async () => { await s.call("ref.name", { body: spec!.view.body.id, name, role, faces: [f] }); await s.reload(s.model!.id); })} />}
          </div>
        ))}
      </div>
    </CardShell>
  );
}

// ── Hole (an assembly's board hole: what's on its other side) ────────────────

function HoleCard({ c, host, onClose }: { c: Extract<Card, { kind: "hole" }>; host: HTMLElement | null; onClose(): void }) {
  const s = useNiulang();
  const h = s.holes.find((x) => x.key === c.hole);
  if (!h) return null;
  const across = s.across && s.across.subject.replace(/^ref:/, "") === h.ref ? s.across : undefined;
  return (
    <CardShell testid="hole-card" type="Hole" host={host} onClose={onClose} title={h.ref}
      lines={[`Hole Ø${h.diameter} mm${h.part ? ` · ${h.part}` : ""}`]}
      ask={{ label: `Ask about ${h.ref}`, run: () => void askInChat(s, `the hole ${h.ref}`, [`Ø${h.diameter} mm`, ...(across ? [across.text] : [])]) }}>
      {across && <div className="nl-across" data-testid="across"><h3>Other side</h3><p>{across.text}</p></div>}
    </CardShell>
  );
}

// ── A named face, from Items ("Named by you") ────────────────────────────────

function RefCard({ refId, host, onClose }: { refId: string; host: HTMLElement | null; onClose(): void }) {
  const s = useNiulang();
  const r = s.refs.find((x) => x.ref.id === refId);
  if (!r) return null;
  const { ref, body } = r;
  const faces = s.viewer.current?.facesOfRefOn(body.key, ref.id) ?? [];
  const users = usersOfRef(s, ref.id, body.key);
  return (
    <CardShell testid="face-card" type={`Named face · ${body.view.body.title}`} host={host} onClose={onClose}
      title={<RefName r={ref} onRename={(name) => void s.run("Renaming…", async () => { await s.call("ref.rename", { ref: ref.id, name }); await s.reload(s.model!.id); })} />}
      lines={[`${ref.geometry.type === "plane" ? "Plane" : ref.geometry.type === "axis" ? "Cylinder or axis" : ref.geometry.type} · ${faces.length} face${faces.length === 1 ? "" : "s"}`, ref.role !== "other" ? `Role: ${ref.role}` : undefined]}
      status={[ref.lost && <span key="lost">Lost: not found in this build; the name and what's about it are kept</span>]}
      ask={{ label: "Ask about this face", run: () => void askInChat(s, `the face ${ref.name}`, [`${faces.length} face(s)`, `used by ${users.map((u) => u.words).join(", ") || "nothing"}`]) }}
      knowledge={wikiOpener(s, `face:${ref.id}`)}>
      <UsedBy users={users} />
      {s.across?.subject === `ref:${ref.id}` && <div className="nl-across" data-testid="across"><h3>Other side</h3><p>{s.across.text}</p></div>}
    </CardShell>
  );
}

// ── The open feature ─────────────────────────────────────────────────────────

function FeatureCard({ host, onClose }: { host: HTMLElement | null; onClose(): void }) {
  const s = useNiulang();
  const f = s.openFeature!;
  const t = Object.values(s.trees).find((x) => x.features.some((y) => y.feature.id === f.feature.id));
  const typeName = t ? typeNameOf(t, f.feature.id) : undefined;
  return (
    <CardShell testid="feature-card" type={`${typeName ?? f.feature.feature} · feature`} host={host} onClose={onClose} title={f.feature.title}
      ask={{ label: "Ask about this feature", run: () => void askInChat(s, `${f.feature.title} (${typeName ?? f.feature.feature})`, [f.text]) }}
      knowledge={wikiOpener(s, `feature:${f.feature.id}`)}>
      <FeatureDetails />
      {/* Colour (Niulang D0227): the faces this feature makes; under it the body's, then the part's. */}
      {!f.feature.deleted && (() => {
        const c = s.bodies.find((b) => b.view.body.id === f.feature.body)?.view.colours;
        return <ColourRow value={(f.feature as { colour?: string }).colour} under={c?.body ? `the body's ${c.body}` : c?.part ? `the part's ${c.part}` : c?.material ? `the material's ${c.material}` : undefined} target={{ feature: f.feature.id }} testid="feature-colour" />;
      })()}
    </CardShell>
  );
}

// ── The item ─────────────────────────────────────────────────────────────────

export function ItemCard({ host, onClose }: { host: HTMLElement | null; onClose(): void }) {
  const s = useNiulang();
  useLens();
  const { model, fit, finding, proposals, holes, refs, call, run } = s;
  const strengthOpen = !!useStrength();
  const nFeatures = Object.values(s.trees).reduce((n, t) => n + t.features.length, 0);
  const refName = (id: string) => refs.find((r) => r.ref.id === id)?.ref.name ?? id;
  const kindLine = useMemo(() => {
    if (!model) return "";
    if (model.kind === "assembly") return `assembly · ${model.instances.length} part${model.instances.length === 1 ? "" : "s"} · ${s.mate.mates?.mates.length ?? 0} mates`;
    const kind = s.items.find((i) => i.id === model.id)?.cellKind;
    return `${kind === "board" ? "board" : "part"} · ${nFeatures} feature${nFeatures === 1 ? "" : "s"}`;
  }, [model, nFeatures, s.mate.mates, s.items]);
  if (!model) return null;
  // One finding of "Can it be made?" picked: only that one stays on the card, so its face can be seen.
  const one = !strengthOpen && !!pickedFinding(s);
  return (
    <CardShell testid="item-card" type={kindLine} host={host} onClose={onClose} title={<span data-testid="details-item">{model.title}</span>}
      status={one ? [] : problems(s)}
      knowledge={one ? undefined : wikiOpener(s)}
      ask={one ? undefined : { label: `Ask about ${model.title}`, run: () => void askInChat(s, model.title, [kindLine, ...problems(s), ...(fit ? fit.findings.map((f) => f.text) : [])]) }}>
      {!one && <>
      <MassLine />
      {/* Each body's Colour row (Niulang D0227): under its features' and faces' own colours, over the part's. */}
      {model.kind === "item" && s.bodies.filter((b) => b.kind === "mechanical").map((b, _i, all) => (
        <ColourRow key={b.key} label={all.length > 1 ? `Colour of ${b.view.body.title}` : "Colour"} value={b.view.colours?.body}
          under={b.view.colours?.part ? `the part's ${b.view.colours.part}` : b.view.colours?.material ? `the material's ${b.view.colours.material}` : undefined}
          target={{ body: b.view.body.id }} testid="body-colour" />
      ))}
      {model.kind === "assembly" && (
        <section data-testid="fit">
          <h3>Fit <button type="button" className="link" onClick={() => void run("Checking fit…", async () => { s.setFinding(undefined); s.setFit(await call("fit.check", { assembly: model.id })); })} title="Check again">Fit check</button></h3>
          {fit && (
            <>
              <p className={fit.ok ? "level-ok" : "level-fail"}>{fit.ok ? "✓ Fits" : `✕ Doesn't fit: ${fit.findings.filter((f) => f.level === "fail").length} failure${fit.findings.filter((f) => f.level === "fail").length === 1 ? "" : "s"}`}</p>
              {fit.findings.map((f, i) => (
                <button key={i} type="button" className={`row nl-finding${finding === i ? " on" : ""}`} data-level={f.level} onClick={() => s.setFinding((x) => (x === i ? undefined : i))}>
                  <span className={`level-${f.level}`} aria-label={f.level}>{LEVEL_ICON[f.level]}</span> {f.text}
                  <div className="muted nl-small">{f.check}{f.margin !== undefined ? ` · margin ${f.margin.toFixed(2)} mm` : ""}</div>
                </button>
              ))}
            </>
          )}
        </section>
      )}
      <MeasurementsSection />
      <DrawSection />
      <MatesSection />
      <ClashSection />
      </>}
      {/* Not while a strength run is set up: the card would cover the faces to click. */}
      {!strengthOpen && <MakeSection />}
      {!one && <StrengthLink />}
      {!one && <WalkthroughLink />}
      {!one && <MotionLink />}
      {model.kind === "assembly" && (
        <section data-testid="interfaces">
          <h3>Interfaces <button type="button" className="link" onClick={() => void run("Proposing…", async () => s.setProposals(await call("interface.propose", { assembly: model.id })))}>Propose</button></h3>
          {proposals && (
            <div className="nl-proposals" data-testid="proposals">
              {!proposals.length && <p className="muted">Nothing to propose: every hole has its interface.</p>}
              {proposals.map((p, i) => (
                <div key={i} className="row nl-proposal">
                  <span className="badge badge-unverified">proposed</span> {p.title}
                  {p.provenance.note && <div className="muted nl-small">{p.provenance.note}</div>}
                  <div className="nl-actions">
                    <button type="button" className="primary" onClick={() => void run("Keeping…", async () => {
                      await call("interface.add", { assembly: model.id, interface: { interface: p.interface, title: p.title, sides: p.sides, tolerance: p.tolerance } });
                      s.setProposals((l) => l?.filter((x) => x !== p));
                      await s.reload(model.id);
                    })}>Keep</button>
                    <button type="button" className="mini" onClick={() => s.setProposals((l) => l?.filter((x) => x !== p))}>Drop</button>
                  </div>
                </div>
              ))}
            </div>
          )}
          {model.interfaces.map((i) => {
            const b = i.sides.find((x) => x.side === "board");
            return (
              <button key={i.id} type="button" className="row" onClick={() => { s.setFocusRef(undefined); if (b?.side === "board") s.ask(b.ref); }}>
                {i.title}
                <div className="muted nl-small">{i.interface} · tolerance {i.tolerance} mm · {i.sides.map((x) => (x.side === "board" ? x.ref : refName(x.namedRef))).join(" ↔ ")}</div>
              </button>
            );
          })}
          {!model.interfaces.length && <p className="muted">None yet.</p>}
          {s.across && <div className="nl-across" data-testid="across"><h3>Other side</h3><p>{s.across.text}</p></div>}
        </section>
      )}
      {holes.length > 0 && (
        <section data-testid="holes">
          <h3>Holes</h3>
          <div className="nl-chips">
            {holes.map((h) => <button key={h.key} type="button" className="chip" onClick={() => { s.setFocusRef(undefined); s.ask(h.ref); }}>{h.ref}</button>)}
          </div>
        </section>
      )}
    </CardShell>
  );
}

// ── Small parts ──────────────────────────────────────────────────────────────

/** A ref's name with Rename beside it. */
function RefName({ r, onRename }: { r: NamedRef; onRename(name: string): void }) {
  const [editing, setEditing] = useState<string>();
  if (editing !== undefined) {
    return (
      <form className="nl-form" onSubmit={(e) => { e.preventDefault(); if (editing.trim() && editing.trim() !== r.name) onRename(editing.trim()); setEditing(undefined); }}>
        <input className="field-input" autoFocus value={editing} onChange={(e) => setEditing(e.target.value)} aria-label={`New name for ${r.name}`} onKeyDown={(e) => { if (e.key === "Escape") { e.stopPropagation(); setEditing(undefined); } }} />
        <div className="nl-actions"><button type="submit" className="primary">Rename</button><button type="button" className="mini" onClick={() => setEditing(undefined)}>Cancel</button></div>
      </form>
    );
  }
  return (
    <span className="nl-ref" data-ref={r.id}>
      {r.name}
      {r.lost && <span className="badge badge-disputed" title="Its faces weren't found in the current STEP">lost</span>}
      {" "}<button type="button" className="mini" onClick={() => setEditing(r.name)}>Rename</button>
    </span>
  );
}

function NameForm({ label, onName }: { label: string; onName(name: string, role: NamedRef["role"]): void }) {
  const [open, setOpen] = useState(false);
  const [name, setName] = useState("");
  const [role, setRole] = useState<NamedRef["role"]>("other");
  if (!open) return <button type="button" className="link" onClick={() => setOpen(true)}>{label}</button>;
  return (
    <form className="nl-form" onSubmit={(e) => { e.preventDefault(); if (name.trim()) onName(name.trim(), role); }}>
      <input className="field-input" autoFocus placeholder="Name, e.g. Standoff 5" value={name} onChange={(e) => setName(e.target.value)} aria-label="Reference name" onKeyDown={(e) => { if (e.key === "Escape") { e.stopPropagation(); setOpen(false); } }} />
      <div className="nl-chips">
        {ROLES.map((r) => <button key={r} type="button" className={`chip${role === r ? " on" : ""}`} onClick={() => setRole(r)}>{r}</button>)}
      </div>
      <div className="nl-actions">
        <button type="submit" className="primary" disabled={!name.trim()}>Name</button>
        <button type="button" className="mini" onClick={() => setOpen(false)}>Cancel</button>
      </div>
    </form>
  );
}
