/**
 * Draw to mate in the app (Niulang D0041, batch 12 item 11; the "Draw to mate" part of
 * docs/mockups/modelling.html): the view state only. Every change is a `niulang.mate.*` command of the
 * session (D0008, Zhinü D0004); the hit test, the type, the readings and the solve are the server's (code,
 * never the app's guess). AI first: the chat agent does all of this with the niulang_mate_* tools, and
 * its mates arrive as proposals here.
 *
 *  J        draw an arrow in the 3D view: from the part that moves onto where it goes
 *  Tab      the next reading (coincident ⇄ distance, concentric ⇄ insert, …)
 *  F        flip
 *  Ctrl+Enter keep · Ctrl+⌫ drop (the drawn proposal, else the agent's oldest proposed mate)
 */
import { useCallback, useEffect, useRef, useState } from "react";
import type { MateDraft, MateProposalAnswer, MatesAnswer, MateSuggestion, Vec3 } from "@niulang/core";
import type { NiulangCall } from "@niulang/kb/tools";

/** A drawn arrow: its ends on screen (px in the view) and where they met a part. */
export interface DrawnArrow {
  from: { x: number; y: number };
  to: { x: number; y: number };
  hitFrom?: { instance: string; at: Vec3 };
  hitTo?: { instance: string; at: Vec3 };
}

export interface MateDraftView {
  arrow?: DrawnArrow;
  proposal: MateProposalAnswer;
  /** Which reading is shown (Tab). */
  reading: number;
  /** The mate as it stands (reading + flip + gap the person typed). */
  mate: MateDraft;
  /** From the code's suggestions (with their reason) rather than an arrow. */
  suggestion?: MateSuggestion;
}

type Run = <T>(label: string, f: () => Promise<T>) => Promise<T | undefined>;

export function useMateState(call: NiulangCall, assembly: string | undefined, run: Run, reload: (id: string) => Promise<void>, fail: (e: unknown) => void) {
  const [mates, setMates] = useState<MatesAnswer>();
  const [drawing, setDrawing] = useState(false);
  const [draft, setDraft] = useState<MateDraftView>();
  const [suggestions, setSuggestions] = useState<{ suggestions: MateSuggestion[]; text: string }>();

  // Only the newest read counts (batch 37 fixD): reads overlap (a kept change's own, each outside change's), and an
  // older answer that comes back later would put back the mates from before.
  const reads = useRef(0);
  const load = useCallback(async () => {
    const n = ++reads.current;
    if (!assembly) return setMates(undefined);
    const got = await call("mates.get", { assembly });
    if (n === reads.current) setMates(got);
  }, [assembly, call]);
  useEffect(() => {
    setDraft(undefined);
    setSuggestions(undefined);
    setDrawing(false);
    void load().catch(fail);
  }, [load]);

  /** An arrow was drawn: propose (the server hit-tests its ends and picks the type). */
  const fromArrow = (arrow: DrawnArrow) => {
    if (!assembly) return;
    setDrawing(false);
    if (!arrow.hitFrom || !arrow.hitTo) {
      fail(new Error(`The arrow's ${!arrow.hitFrom ? "tail" : "tip"} isn't on a part: draw from a part onto another.`));
      return;
    }
    void run("Reading the arrow…", async () => {
      const p = await call("mate.propose", { assembly, from: arrow.hitFrom!, to: arrow.hitTo! });
      setDraft({ arrow, proposal: p, reading: 0, mate: p.mate });
    });
  };

  /** Ask again with the mate as the person has it now (another reading, flipped, a gap typed). */
  const repropose = (d: MateDraftView, mate: MateDraft, reading = d.reading) => {
    if (!assembly || !mate.b) return;
    void run("Solving…", async () => {
      const p = await call("mate.propose", { assembly, from: mate.a, to: mate.b!, mate: mate.mate, ...(mate.flip !== undefined ? { flip: mate.flip } : {}), ...(mate.offset !== undefined ? { offset: mate.offset } : {}), ...(mate.angle !== undefined ? { angle: mate.angle } : {}) });
      setDraft({ ...d, proposal: { ...p, readings: d.proposal.readings, ...(d.proposal.question ? { question: d.proposal.question } : {}) }, reading, mate: { ...p.mate, ...(mate.interface ? { interface: mate.interface } : {}) } });
    });
  };

  const nextReading = () => {
    if (!draft || draft.proposal.readings.length < 2) return false;
    const i = (draft.reading + 1) % draft.proposal.readings.length;
    repropose(draft, { ...draft.proposal.readings[i]!.mate, flip: draft.mate.flip }, i);
    return true;
  };
  const flip = () => {
    if (!draft) return false;
    repropose(draft, { ...draft.mate, flip: !draft.mate.flip });
    return true;
  };
  const setGap = (offset: number) => draft && repropose(draft, { ...draft.mate, mate: draft.mate.mate === "coincident" && offset ? "distance" : draft.mate.mate, offset });

  const after = async (a: MatesAnswer) => {
    setMates(a);
    setDraft(undefined);
    if (assembly) await reload(assembly);
  };

  /** Keep: the drawn proposal; else the oldest proposed mate (an agent's). */
  const keep = () => {
    if (!assembly) return false;
    if (draft) {
      const reason = draft.suggestion?.reason ?? draft.proposal.readings[draft.reading]?.why;
      void run("Keeping the mate…", async () => after(await call("mate.add", { assembly, mate: { ...draft.mate, ...(reason ? { reason } : {}) } })));
      return true;
    }
    const p = mates?.mates.find((m) => m.state === "proposed");
    if (!p) return false;
    void run("Keeping the mate…", async () => after(await call("mate.decide", { assembly, mate: p.id, keep: true })));
    return true;
  };
  const drop = () => {
    if (!assembly) return false;
    if (draft) {
      setDraft(undefined);
      return true;
    }
    const p = mates?.mates.find((m) => m.state === "proposed");
    if (!p) return false;
    void run("Dropping the mate…", async () => after(await call("mate.decide", { assembly, mate: p.id, keep: false })));
    return true;
  };
  /** Keep or drop an agent's proposed mate (its row in Items, Zhinü D0380); resolves when done, so Keep all goes one by one. */
  const decide = async (id: string, keepIt: boolean): Promise<void> => {
    if (!assembly) return;
    await run(keepIt ? "Keeping the mate…" : "Dropping the mate…", async () => after(await call("mate.decide", { assembly, mate: id, keep: keepIt })));
  };
  const remove = (id: string) => assembly && void run("Removing the mate…", async () => after(await call("mate.remove", { assembly, mate: id })));
  const edit = (id: string, p: { flip?: boolean; offset?: number; suppressed?: boolean }) => assembly && void run("Solving…", async () => after(await call("mate.edit", { assembly, mate: id, ...p })));
  const suggest = () => assembly && void run("Looking at what's free…", async () => setSuggestions(await call("mate.suggest", { assembly })));
  /** Show one suggestion as the proposal (ghost, readings, fit after). */
  const trySuggestion = (sg: MateSuggestion) => {
    if (!assembly || !sg.mate.b) return;
    void run("Solving…", async () => {
      const p = await call("mate.propose", { assembly, from: sg.mate.a, to: sg.mate.b!, mate: sg.mate.mate, ...(sg.mate.flip !== undefined ? { flip: sg.mate.flip } : {}) });
      setDraft({ proposal: p, reading: Math.max(0, p.readings.findIndex((r) => r.mate.mate === sg.mate.mate)), mate: { ...p.mate, ...(sg.mate.interface ? { interface: sg.mate.interface } : {}) }, suggestion: sg });
    });
  };

  return { mates, loadMates: load, drawing, setDrawing, draft, setDraft, fromArrow, nextReading, flip, setGap, keep, drop, decide, remove, edit, suggestions, suggest, trySuggestion };
}

export type MateState = ReturnType<typeof useMateState>;
