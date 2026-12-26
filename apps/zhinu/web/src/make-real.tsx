/**
 * Make it real (D0540, core make-real.ts) on the walkthrough's card: the way from the breadboard to a board in a case, each
 * step with what was found and the window that does it. The server judges it from the cell's files; nothing is kept here.
 */
import { useCallback, useEffect, useMemo, useState } from "react";
import { type Project, REAL_ID, type RealStep, realWalkthrough, type SessionClient, type Walkthrough } from "@zhinu/core";
import { boardViewer } from "./board/api.ts";
import { showLayoutChecks } from "./board/CheckPane.tsx";
import { ensureDesignBoard } from "./board/design-board.ts";
import { useZhinu } from "./context.tsx";
import { openGuided } from "./guide.tsx";
import { niulangUrl, openInNiulang } from "./other-app.ts";
import { showOnSchematic } from "./show.ts";
import { toast } from "./table/TableView.tsx";

/** Several things change at once when a board is edited: asked once, after (ms). */
const SETTLE_MS = 600;

/** Start it at what is next. */
export function playReal(client: SessionClient | undefined, play: (p: { id: string; step: number }) => void): void {
  if (!client) return void toast("This needs the Qixi server.");
  void client.call("real.get", {}).then(({ steps }) => {
    const next = steps.findIndex((s) => s.state === "next");
    play({ id: REAL_ID, step: next < 0 ? steps.length - 1 : next });
  }, (e: Error) => toast(e.message));
}

export interface CellReal { steps: RealStep[]; walkthrough: Walkthrough; ask(): void }

/** The steps of the open cell, while the card is up. */
export function useReal(client: SessionClient | undefined, cell: string | undefined, project: Project | undefined, on: boolean): CellReal | undefined {
  const [got, setGot] = useState<{ cell: string; steps: RealStep[] }>();
  const ask = useCallback(() => {
    if (client && cell) void client.call("real.get", {}).then((r) => setGot({ cell, steps: r.steps }), () => undefined);
  }, [client, cell]);
  useEffect(() => {
    if (!on || !client || !cell) return;
    ask();
    let t: ReturnType<typeof setTimeout> | undefined;
    const soon = () => (clearTimeout(t), void (t = setTimeout(ask, SETTLE_MS)));
    const offs = [client.on("txn", soon), client.on("wiring", soon), client.on("board", soon), client.on("layout", soon), client.on("drc", soon), client.on("files", soon), client.on("kbChanged", soon)];
    window.addEventListener("focus", soon); // back from Niulang
    return () => {
      clearTimeout(t);
      window.removeEventListener("focus", soon);
      for (const off of offs) off();
    };
  }, [on, client, cell, ask]);
  return useMemo(() => {
    if (!on || !project || !got || got.cell !== cell) return undefined;
    const symbols = Object.values(project.sheets).flatMap((s) => s.symbols);
    return { steps: got.steps, ask, walkthrough: realWalkthrough(got.steps, (ref) => symbols.find((x) => x.annotations.some((a) => a.reference === ref))?.uuid) };
  }, [on, got, cell, ask, project?.sheets]);
}

const OPEN: Record<RealStep["open"], string> = { breadboard: "Open the breadboard", part: "Show the part", startBoard: "Start the board", board: "Open the board", check: "Open the checks", export: "Export…", niulang: "Open in Niulang" };
const MARK = { done: "✓", next: "→", later: "·" } as const, WORD = { done: "done", next: "next", later: "not done" } as const;

/** Under the step's words: how it stands, its window, and the whole way. */
export function RealLine({ of, step: k, onStep }: { of: CellReal; step: number; onStep(k: number): void }) {
  const z = useZhinu(), client = z.src.client, cell = z.src.designId, s = of.steps[k]!;
  const design = z.src.designs.find((d) => d.id === cell), folders = design?.folders ?? [], label = design?.label ?? "This cell";
  const part = of.walkthrough.steps[k]!.anchor;
  const open = () => {
    if (s.open === "breadboard") return openGuided("breadboard", client, folders, label);
    if (s.open === "part") return showOnSchematic(part);
    if (s.open === "export") return z.setInterop("export");
    if (s.open === "niulang") return s.item ? void window.open(niulangUrl(s.item), "qixi-niulang") : void openInNiulang(client, { folders }, label, toast);
    if (!client) return toast("This needs the Qixi server.");
    const show = () => ensureDesignBoard(client, cell).then(() => (boardViewer.reveal("2d"), s.open === "check" ? showLayoutChecks(cell) : undefined));
    if (s.open !== "startBoard") return void show();
    if (z.features && !z.has("layout")) return toast("Layouts are the layout add-on, which is off: turn it on in Settings → Add-ons.");
    void client.call("layout.start", { from: "schematic" }).then((r) => (toast(r.text.split("\n")[0] ?? "Layout started."), of.ask(), show()), (e: Error) => toast(e.message));
  };
  return (
    <>
      <div className="walk-guide" data-testid="real-line">
        {!(s.open === "part" && !s.ref) && <button type="button" className="mini" onClick={open}>{OPEN[s.open]}</button>}
        <span className={s.state === "done" ? "good" : "muted"} role="status">{s.says}</span>
      </div>
      <div className="walk-guide" role="group" aria-label="All steps">
        {of.steps.map((x, i) => (
          <button key={x.key} type="button" className={`chip${i === k ? " on" : ""}`} aria-pressed={i === k} aria-label={`${x.title}: ${WORD[x.state]}`} title={x.says} data-state={x.state} onClick={() => onStep(i)}>{MARK[x.state]} {x.title}</button>
        ))}
      </div>
    </>
  );
}
