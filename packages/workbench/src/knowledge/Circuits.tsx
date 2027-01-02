/**
 * A part's example circuits and block diagrams in its datasheet (Qixi Q0596, Q0597): the picture is the button to the
 * cell's own schematic window; an example can be copied into the person's project.
 */
import type { WikiCircuit, WikiInline } from "@zhinu/core";
import type { ReactNode } from "react";
import { said } from "@zhinu/core/words";

export interface CircuitActs {
  open(c: WikiCircuit): void;
  copy?(c: WikiCircuit): void;
}
const src = (svg: string) => `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;

export function Circuits({ circuits, acts, inline }: { circuits: readonly WikiCircuit[]; acts?: CircuitActs | undefined; inline(xs: WikiInline[]): ReactNode }) {
  return circuits.map((c) => {
    const pictures = c.picture && <><img className="light" src={src(c.picture.light)} alt="" /><img className="dark" src={src(c.picture.dark)} alt="" /></>;
    return (
      <figure className="wiki-circuit" key={c.cell}>
        <figcaption><b>{c.title}</b>{c.about && <div className="wiki-meta">{c.about}</div>}</figcaption>
        {acts ? <button type="button" className="wiki-circuit-sheet" aria-label={`${said("Open in the Schematic window")}: ${c.title}`} onClick={() => acts.open(c)}>{pictures ?? c.title}</button> : <div className="wiki-circuit-sheet">{pictures}</div>}
        <div className="wiki-circuit-foot">
          <span className="wiki-meta">{c.from ? <>{said("Drawn by Qixi, after")} {inline(c.from)}</> : said("Drawn by Qixi")}. {c.drawing === "application" && (c.simulated ? `${said("Simulated")}: ${c.simulated}` : said("Not simulated."))}</span>
          {c.drawing === "application" && acts?.copy && <button type="button" className="mini" onClick={() => acts.copy!(c)}>{said("Copy into my project")}</button>}
        </div>
      </figure>
    );
  });
}
