/**
 * What a run's firmware sent over serial, beside its waveforms (D0526): each line with the time it began, from
 * `firmware.json` in the run's folder. Nothing for a run without firmware. The text is the sketch's own, shown as text.
 */
import { FIRMWARE_RESULT_FILE, type FirmwareRun, firmwareSpeed, readFirmwareJson, shortLine } from "@zhinu/core";
import type { SessionClient } from "@zhinu/core";
import { useEffect, useRef, useState } from "react";
import { readText } from "../workbench/tabs.ts";
import "./sim.css";

/** Lines drawn at once per part; the rest are in the file. */
const LINES = 500;
/** A plot window narrower than this (px) has the text under the waveforms, not beside them. */
const BESIDE = 760;

/** `files`: the plot's run files (`…/out.raw`), with a name each when there are several. `stamp`: changes when they are read again. */
export function SerialOutput({ client, files, stamp }: { client: SessionClient | undefined; files: { id: string; label?: string }[]; stamp?: string }) {
  const [runs, setRuns] = useState<{ label?: string; run: FirmwareRun }[]>([]);
  const key = files.filter((f) => /(^|[/:])out\.raw$/i.test(f.id)).map((f) => `${f.id}\t${f.label ?? ""}`).slice(0, 20).join("\n");
  useEffect(() => {
    if (!client || !key) return setRuns([]);
    let live = true;
    void Promise.all(key.split("\n").map(async (k) => {
      const [id = "", label] = k.split("\t");
      try {
        const run = readFirmwareJson(await readText(client, id.replace(/out\.raw$/i, FIRMWARE_RESULT_FILE)));
        return run?.parts.length ? { run, ...(label ? { label } : {}) } : undefined;
      } catch {
        return undefined; // no firmware in that run
      }
    })).then((r) => live && setRuns(r.filter((x) => x !== undefined)));
    return () => void (live = false);
  }, [client, key, stamp]);
  const box = useRef<HTMLElement>(null);
  const shown = runs.length > 0;
  useEffect(() => {
    const main = box.current?.parentElement;
    if (!main) return;
    const see = new ResizeObserver(() => main.classList.toggle("sim-serial-below", main.clientWidth < BESIDE));
    see.observe(main);
    return () => (see.disconnect(), main.classList.remove("sim-serial-below"));
  }, [shown]);
  if (!shown) return null;
  return (
    <aside ref={box} className="sim-serial" aria-label="Serial output">
      <strong>Serial output</strong>
      {runs.map(({ label, run }, i) => (
        <section key={i}>
          {runs.length > 1 && <div className="muted">{label ?? `Run ${i + 1}`}</div>}
          {run.parts.map((p) => (
            <div key={`${p.ref}-${p.analysis}`}>
              <div className="muted small">{p.ref} · {p.file}{p.baud ? ` · ${p.baud} baud` : ""}{run.parts.some((x) => x.analysis > 0) ? ` · step ${p.analysis + 1}` : ""}</div>
              {p.error && <p className="sim-missing" role="alert">{p.error}</p>}
              {p.lines.length ? (
                <table aria-label={`Serial output of ${p.ref}`}>
                  <tbody>{p.lines.slice(0, LINES).map((l, k) => <tr key={k}><td className="muted" title="When its first character was sent">{(l.t * 1000).toFixed(3)} ms</td><td>{shortLine(l.text)}</td></tr>)}</tbody>
                </table>
              ) : <p className="muted small">Nothing sent.</p>}
              {(p.lines.length > LINES || p.cut) && <p className="muted small">{p.lines.length > LINES ? `${p.lines.length - LINES} more lines are in the run's ${FIRMWARE_RESULT_FILE}.` : ""}{p.cut ? " It sent more than is kept." : ""}</p>}
            </div>
          ))}
          {run.warnings.map((w) => <p key={w} className="small sim-serial-warn">{w}</p>)}
          <p className="muted small">Took {firmwareSpeed(run.seconds, simulated(run))}.</p>
        </section>
      ))}
    </aside>
  );
}

/** Simulated time in all: a part's steps one after another (parts run side by side). */
const simulated = (r: FirmwareRun) => Math.max(...[...new Set(r.parts.map((p) => p.ref))].map((ref) => r.parts.filter((p) => p.ref === ref).reduce((a, p) => a + p.simulated, 0)));
