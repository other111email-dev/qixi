/** No connection, and what to do: under the bar, and in the Chat window and the files of a phone, which lie over the bar's (Q0126). */
import { useLineSays } from "../reconnect.ts";

export function LostLine({ inChat }: { inChat?: boolean }) {
  const lost = useLineSays();
  if (!lost) return null;
  const line = <>
    <span>{lost.words}</span>{" "}
    {lost.button && <button type="button" className="mini" title={lost.button.title} onClick={lost.button.run}>{lost.button.label}</button>}
  </>;
  return inChat ? <div className="file-note phone-lost" role="status" data-testid="connection-note-chat">{line}</div> : line;
}
