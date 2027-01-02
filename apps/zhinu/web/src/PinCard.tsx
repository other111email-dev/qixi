/**
 * The card of one or more selected pins (batch 18 item 10, D0385): part, number and name, electrical type, its net
 * (a link) and the other pins on it (links), the datasheet row it came from (D0135), and Ask about this (D0165).
 * Shift+click adds pins; with several, one line each and "Ask about these". Same look as the part card (InfoPanel).
 * What's known about the pin is on its part's Knowledge wiki page: the one Knowledge link (Qixi Q0047).
 */
import type { DatasheetDoc } from "@zhinu/core";
import { useEffect, useState } from "react";
import { askInChat } from "./ask-about.tsx";
import { useZhinu } from "./context.tsx";
import { datasheetRow, type PinInfo, pinName, pinRef } from "./pin-card.ts";

interface Props {
  pins: PinInfo[];
  onClose(): void;
  /** Open the part's page in the Knowledge wiki (Qixi Q0047; a pin's knowledge is on its part's page). */
  onKnowledge?(partId: string): void;
  /** Select the part (its card). */
  onPart(id: string): void;
  /** Show a net (selects a wire of it on this sheet, else lights it up). */
  onNet(net: string): void;
  /** Select another pin on the net, when it is on this sheet; undefined when it isn't. */
  pinKeyOf(ref: string, pin: string): string | undefined;
  onPin(key: string): void;
}

export function PinCard({ pins, onClose, onKnowledge, onPart, onNet, pinKeyOf, onPin }: Props) {
  const z = useZhinu();
  const client = z.src.client;
  const one = pins.length === 1 ? pins[0] : undefined;
  const [ds, setDs] = useState<DatasheetDoc>();
  // Without a part number its Value may still name the part ("LM358"), enough to look for a datasheet.
  const mpn = one?.mpn || one?.value || "";
  useEffect(() => {
    setDs(undefined);
    if (!client || !mpn) return;
    let live = true;
    client.call("datasheet.get", { mpn }).then((r) => live && setDs(r.datasheet), () => undefined);
    return () => void (live = false);
  }, [client, mpn]);
  const row = one ? datasheetRow(ds, one.pin, one.name) : undefined;
  const ask = () => askInChat(pins.map(pinRef));

  if (!one)
    return (
      <aside className="panel info pin-card" aria-label="Pins">
        <button className="close" onClick={onClose} aria-label="Close">×</button>
        <div className="info-head"><h2>{pins.length} pins</h2></div>
        {pins.map((p) => (
          <div key={p.key} className="info-line">
            <button className="link" onClick={() => onPin(p.key)}>{pinName(p)}</button> <span className="muted">· {p.typeWords} · {p.net ? `net ${p.net}` : "no net"}</span>
          </div>
        ))}
        <div className="info-sections">
          <button className="primary" onClick={ask} title="Put these pins into the chat's input, to ask about them">Ask about these {pins.length} pins</button>
        </div>
      </aside>
    );

  const shown = one.others.slice(0, 12);
  return (
    <aside className="panel info pin-card" aria-label={`Pin ${one.ref}.${one.pin}`}>
      <button className="close" onClick={onClose} aria-label="Close">×</button>
      <div className="info-head">
        <h2>{one.ref}.{one.pin}</h2>
        {one.name && <span className="info-field" title="Pin name">{one.name}</span>}
        <span className="info-field pin-type" title="Electrical type (KiCad's)">{one.typeWords}</span>
      </div>
      <div className="info-line info-part">
        pin of <button className="link" onClick={() => onPart(one.id)} title={`${one.ref}'s card`}>{one.ref}{one.value ? ` ${one.value}` : ""}</button>
      </div>
      <div className="info-line">
        {one.net ? <>on net <button className="link" onClick={() => onNet(one.net!)} title="Show the net">{one.net}</button></> : <span className="muted">not on a net</span>}
      </div>
      {one.net && (
        <div className="info-line pin-others">
          {one.others.length === 0 ? (
            <span className="muted">no other pins on it</span>
          ) : (
            <>
              <span className="muted">with </span>
              {shown.map((o, i) => {
                const key = pinKeyOf(o.ref, o.pin);
                const label = `${o.ref}.${o.pin}${o.name && o.name !== o.pin ? ` ${o.name}` : ""}`;
                return (
                  <span key={`${o.ref}.${o.pin}`}>
                    {i > 0 && ", "}
                    {key ? <button className="link" onClick={() => onPin(key)}>{label}</button> : <span title="On another sheet">{label}</span>}
                  </span>
                );
              })}
              {one.others.length > shown.length && <span className="muted"> and {one.others.length - shown.length} more</span>}
            </>
          )}
        </div>
      )}
      {row && (
        <div className="info-line pin-datasheet" title={`From the datasheet reading of ${ds?.part.mpn ?? one.mpn}${row.ref ? `, page ${row.ref.page}` : ""}`}>
          <span className="muted">datasheet: </span>
          {row.name}
          {row.type && <span className="muted"> · {row.type}</span>}
          {row.description && <span> · {row.description}</span>}
          {row.ref && <span className="muted"> · p. {row.ref.page}</span>}
        </div>
      )}
      <div className="info-sections">
        <button className="primary" onClick={ask} title="Put this pin into the chat's input, to ask about it">Ask about {one.ref}.{one.pin}</button>
      </div>
      {onKnowledge && (
        <div className="info-line info-footer">
          <button className="link" data-testid="card-knowledge" onClick={() => onKnowledge(one.id)} title={`What's known about ${one.ref} and its pins: its page in the Knowledge wiki (role, groups, chains, probes, failure modes, notes, history)`}>Knowledge</button>
        </div>
      )}
    </aside>
  );
}
