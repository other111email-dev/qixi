/** No connection, and what to do: under the bar, and in the Chat window and the files of a phone, which lie over the bar's (Q0126). */
import { NO_CONNECTION } from "../plain-error.ts";
import { useLineSays } from "../reconnect.ts";
import { usePhoneLayout } from "./narrow.ts";

/**
 * In a room and the task list, on a computer: the bar's line is far from where one reads (Ben, 2026-12-31, saw "no
 * connection" there and the button only later). A phone has it over the whole chat already.
 */
export function RoomLost() {
  const phone = usePhoneLayout(), lost = useLineSays();
  return lost && !phone ? <div className="file-note" role="status" data-testid="room-lost"><LostLine /></div> : null;
}
/** "There is no connection" isn't said beside a line that says so already, with what to do. */
export function useErrorShown(err: string | undefined): string | undefined {
  const lost = useLineSays();
  return lost && err === NO_CONNECTION ? undefined : err;
}

export function LostLine({ inChat }: { inChat?: boolean }) {
  const lost = useLineSays();
  if (!lost) return null;
  const line = <>
    <span>{lost.words}</span>{" "}
    {lost.button && <button type="button" className="mini" title={lost.button.title} onClick={lost.button.run}>{lost.button.label}</button>}
  </>;
  return inChat ? <div className="file-note phone-lost" role="status" data-testid="connection-note-chat">{line}</div> : line;
}
