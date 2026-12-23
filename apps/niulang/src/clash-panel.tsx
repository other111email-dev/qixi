/**
 * The clash check in Details (Niulang D0090–D0092, batch 16 item 3): "Check clashes" on an open assembly asks
 * `niulang.clash.check`; each clash is listed in words with its volume and depth and lit red in the 3D view;
 * touching pairs (within the assembly's tolerance) are listed apart, muted: not clashes. Clicking a clash shows
 * only that one in red. Information first (D0352): one button, the rest is the list.
 */
import { useEffect, useState } from "react";
import { pairWords } from "@niulang/core";
import { useNiulang } from "./state.tsx";

export function ClashSection() {
  const s = useNiulang();
  // Held in the app state (not here) so problems() in cards.tsx can put "✕ Clash: …" on the card and the 3D view.
  const report = s.clash, setReport = s.setClash;
  const [only, setOnly] = useState<number>();
  const model = s.model;
  const asm = model?.kind === "assembly" ? model.id : undefined;

  // A new assembly (or one changed by a mate): the old answer no longer holds (state.tsx drops the report).
  useEffect(() => { setOnly(undefined); }, [asm, s.rev]);
  useEffect(() => {
    const shown = report?.clashes.filter((_c, i) => only === undefined || i === only).flatMap((c) => (c.mesh ? [c.mesh] : []));
    s.viewer.current?.setClashes(shown?.length ? shown : undefined);
  }, [report, only, s.loaded]);
  useEffect(() => () => s.viewer.current?.setClashes(undefined), []);

  if (!asm) return null;
  const check = () => void s.run("Checking clashes…", async () => { setOnly(undefined); setReport(await s.call("clash.check", { assembly: asm })); });
  return (
    <section data-testid="clashes">
      <h3>Clashes <button type="button" className="mini" onClick={check} data-testid="clash-check">Check clashes</button></h3>
      {report && (
        <>
          <p className={report.clashes.length ? "level-fail" : "level-ok"} data-testid="clash-status">
            {report.clashes.length ? `✕ ${report.clashes.length} clash${report.clashes.length === 1 ? "" : "es"}` : "✓ No clashes"}
            <span className="muted nl-small"> · tolerance {report.tolerance} mm · {report.ms} ms</span>
          </p>
          {report.clashes.map((c, i) => (
            <button key={`${c.a}/${c.b}/${c.bodies.join("/")}`} type="button" className={`row nl-finding${only === i ? " on" : ""}`} data-level="fail" data-clash={`${c.a}/${c.b}`} onClick={() => setOnly((x) => (x === i ? undefined : i))}>
              <span className="level-fail" aria-label="clash">✕</span> {pairWords(c)}
            </button>
          ))}
          {report.touching.length > 0 && (
            <div data-testid="clash-touching">
              <p className="muted nl-small">Touching, not clashes (within {report.tolerance} mm):</p>
              {report.touching.map((c) => <div key={`${c.a}/${c.b}/${c.bodies.join("/")}`} className="row muted nl-small" data-touching={`${c.a}/${c.b}`}>{c.aAlias} and {c.bAlias}</div>)}
            </div>
          )}
          {report.left && <p className="muted nl-small">{report.left.join(". ")}.</p>}
          {report.skipped.length > 0 && <p className="muted nl-small">Not checked: {report.skipped.map((x) => `${x.alias} (${x.why})`).join("; ")}</p>}
        </>
      )}
    </section>
  );
}
