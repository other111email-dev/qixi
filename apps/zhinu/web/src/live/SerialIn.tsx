/** Text for the running program's Serial (Q0160): one line, sent with a line's end as the Arduino IDE's monitor does. Shown only where the run takes it. */
import type { SessionClient } from "@zhinu/core";
import { useState } from "react";
import { toast } from "../table/TableView.tsx";

export function SerialIn({ client, board, run }: { client: SessionClient; board: string; run: string }) {
  const [text, setText] = useState("");
  const send = () => {
    if (!text) return;
    client.call("live.input", { ref: board, input: { kind: "serial", value: `${text}\n` }, run }).then(() => setText(""), (e: Error) => toast(e.message));
  };
  return (
    <form className="live-send" onSubmit={(e) => (e.preventDefault(), send())}>
      <input value={text} onChange={(e) => setText(e.target.value)} maxLength={255} placeholder="Text for the program" aria-label="Text for the program" />
      <button className="mini" title="Send it to the program's Serial, with a line's end">Send</button>
    </form>
  );
}
