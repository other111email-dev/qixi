/**
 * A guided first project on its example's schematic (D0540, core guides.ts): played like any walkthrough, on the same card.
 * Here a step is judged by the program and the live run, goes on by itself when it is done, and opens the window it is about.
 */
import { onCellRenamed } from "./cell-renames.ts";
import { useEffect, useMemo, useRef, useState } from "react";
import { type CodeProgram, type Guide, GUIDE_ID, type GuidePlace, guideDone, GUIDES, type GuideStep, guideWalkthrough, type Project, type SessionClient, type Walkthrough } from "@zhinu/core";
import { boardViewer } from "./board/api.ts";
import { openCode } from "./code/open.ts";
import { useLive } from "./code/use-live.ts";
import { afterDrawing } from "./after-drawing.ts";
import { useZhinu } from "./context.tsx";
import { openIn3D } from "./other-app.ts";
import { toast } from "./table/TableView.tsx";

/** How long "Done" stands before the next step comes up (ms): long enough to be read. */
const NEXT_MS = 1500;

/** The cell whose guide starts as soon as it is open, or now when it is: an example picked from the list. */
let starting: string | undefined;
const PICKED = "zhinu-guide-next";
export const guideNext = (cell: string) => { starting = cell; window.dispatchEvent(new CustomEvent(PICKED)); };
/** The step each cell's guide was at, as long as this page is open; closing the card keeps it. */
const reached = new Map<string, number>();
onCellRenamed(({ from, to }) => {
  const step = reached.get(from);
  if (step !== undefined) (reached.delete(from), reached.set(to, step));
  if (starting === from) starting = to;
});

export interface CellGuide { guide: Guide; walkthrough: Walkthrough; shipped: string | undefined }

/** The open cell's example, when it came from one, and that example's guide, when it has one. */
export function useCellGuide(client: SessionClient | undefined, cell: string | undefined, project: Project | undefined): { example: boolean; guide: CellGuide | undefined } {
  const [of, setOf] = useState<{ cell: string; guide: Guide | undefined; shipped: string | undefined; at: GuidePlace }>();
  const { setPlaying, playing } = useZhinu();
  const ready = !!project;
  useEffect(() => onCellRenamed((r) => setOf((o) => (o?.cell === r.from ? { ...o, cell: r.to } : o))), []);
  const [again, setAgain] = useState(0);
  useEffect(() => {
    const picked = () => { if (starting === cell) setAgain((n) => n + 1); };
    window.addEventListener(PICKED, picked);
    return () => window.removeEventListener(PICKED, picked);
  }, [cell]);
  useEffect(() => { if (cell && playing?.id === GUIDE_ID) reached.set(cell, playing.step); }, [cell, playing]);
  useEffect(() => {
    if (!client || !cell || !ready) return;
    let on = true;
    const ask = () => void client.call("examples.of", {}).then(async (r) => {
      const guide = GUIDES[r.example ?? ""];
      const me = client.hello.access;
      const at = { own: !me?.signIn && (me?.level ?? "owner") === "owner", noBuild: guide && (await client.call("code.list", {}).catch(() => undefined))?.noBuild };
      if (!on) return;
      setOf(r.example === undefined ? undefined : { cell, guide, shipped: r.shipped, at });
      if (starting !== cell) return;
      starting = undefined;
      // Where they were; from the start again once they had come to the end.
      const was = reached.get(cell) ?? 0;
      if (guide) setPlaying({ id: GUIDE_ID, step: was < guide.steps.length - 1 ? was : 0 });
    }, () => undefined);
    // One just picked plays its steps as it opens; for any other this can wait.
    const off = starting === cell ? ask() : afterDrawing(ask);
    return () => (off?.(), void (on = false));
  }, [client, cell, ready, again]);
  return useMemo(() => {
    const here = of?.cell === cell ? of : undefined, g = here?.guide;
    const walkthrough = here && g && project && guideWalkthrough(g, project, here.at);
    return { example: !!here, guide: walkthrough ? { guide: g, walkthrough, shipped: here.shipped } : undefined };
  }, [of, cell, project?.sheets]);
}

const OPEN = { code: "Open the Code window", breadboard: "Open the assembly", niulang: "Open in 3D" } as const;

/** Under the step's words: the window it is about, and whether it is done. */
export function GuideLine({ of, step: k, onStep }: { of: CellGuide; step: number; onStep(k: number): void }) {
  const z = useZhinu(), client = z.src.client, cell = z.src.designId;
  const step = of.guide.steps[k]!;
  const live = useLive(client, cell).state;
  const [program, setProgram] = useState<CodeProgram>();
  useEffect(() => {
    if (!client) return;
    const read = () => void client.call("code.list", {}).then((r) => setProgram(r.programs[0]), () => undefined);
    read();
    return client.on("code", read);
  }, [client, cell]);

  // Where the knobs were when the step came up (or when the run came, if later): turning is measured from there.
  const from = useRef<{ step: number; run: string | undefined; at: Record<string, number> }>({ step: -1, run: undefined, at: {} });
  if (from.current.step !== k || from.current.run !== live?.id) from.current = { step: k, run: live?.id, at: Object.fromEntries(Object.entries(live?.parts ?? {}).flatMap(([r, p]) => (p.position === undefined ? [] : [[r, p.position]]))) };
  // A step about the breadboard isn't over before the person has it in front of them, whatever the run does meanwhile.
  const [opened, setOpened] = useState<number>();
  const looked = step.open !== "breadboard" || opened === k || boardViewer.shows === "breadboard";
  const now = !!step.done && looked && guideDone(step.done, { program, live, shipped: of.shipped, from: from.current.at });
  // Once done it stays done: a blinking light goes out again. A step gone back to waits for Next, so Back isn't undone at once.
  const [done, setDone] = useState<number>();
  const furthest = useRef(k), again = k < furthest.current;
  useEffect(() => {
    furthest.current = Math.max(furthest.current, k);
    setDone(undefined);
  }, [k]);
  useEffect(() => { if (now) setDone(k); }, [now, k]);
  const isDone = done === k;
  useEffect(() => {
    if (!isDone || again) return;
    const t = setTimeout(() => {
      onStep(k + 1);
      const next = of.guide.steps[k + 1];
      if (next) toast(`${step.title}: done. Next, ${next.title}`); // seen from another window's tab too
    }, NEXT_MS);
    return () => clearTimeout(t);
  }, [isDone, again, k]);

  return (
    <div className="walk-guide" data-testid="guide-line">
      {step.open && <button type="button" className="mini" onClick={() => (setOpened(k), openGuided(step.open!, client, z.src.designs.find((d) => d.id === cell)?.folders ?? [], z.src.designs.find((d) => d.id === cell)?.label ?? "This cell"))}>{OPEN[step.open]}</button>}
      {step.done && <span className={isDone ? "good" : "muted"} role="status">{isDone ? "Done" : step.waits}</span>}
    </div>
  );
}

export function openGuided(what: NonNullable<GuideStep["open"]>, client: SessionClient | undefined, folders: readonly string[], label: string): void {
  if (what === "code") return openCode();
  if (!client) return void toast("This needs the Qixi server.");
  // Laid out from the schematic the first time, as Add a view… › Assembly does.
  const kept = client.call("wiring.get", {}).then((v) => (v.kept ? undefined : client.call("wiring.write", { wiring: v.wiring, ...(v.hash ? { baseHash: v.hash } : {}), why: "For the guided project" }).then(() => undefined)));
  void kept.then(() => {
    if (what === "breadboard") boardViewer.reveal(undefined, { show: "breadboard" });
    else void openIn3D(client, { folders }, label, toast, label === "Knob arm" ? undefined : "breadboard");
  }, (e: Error) => toast(e.message));
}
