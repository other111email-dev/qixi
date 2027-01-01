/** The one way to a newer Qixi Connect (Qixi Q0571): a button, and then the line for that computer's terminal. */
import { kbAddress, type SessionClient } from "@zhinu/core";
import { useState } from "react";
import { plainError } from "../plain-error.ts";
import { connectStep, copyText } from "./connect-line.ts";

/** A line for a terminal, with its button. */
export function CopyLine({ text, label, copied, copy }: { text: string; label: string; copied: boolean; copy(text: string): void }) {
  return (
    <div className="agent-copy">
      <input readOnly value={text} aria-label={label} spellCheck={false} onFocus={(e) => e.target.select()} />
      <button type="button" className="mini" aria-label={`Copy: ${label}`} onClick={() => copy(text)}>{copied ? "Copied" : "Copy"}</button>
    </div>
  );
}

/** `name`: the computer's, where it is known. It goes by itself once the newer one is connected: whoever shows it knows that from the server. */
export function UpdateConnect({ client, name }: { client: Pick<SessionClient, "call">; name?: string }) {
  const [busy, setBusy] = useState(false), [error, setError] = useState(""), [copied, setCopied] = useState(""), [line, setLine] = useState<string>();
  const copy = (text: string) => copyText(text, () => (setCopied(text), setError("")), setError);
  const make = () => {
    setBusy(true);
    setError("");
    client.call("ai.program.code", { computer: true }).then((r) => {
      const made = connectStep(r.url ? r.url.replace(/\/mcp$/, "") : `${location.origin}${kbAddress("/")}`.replace(/\/$/, ""), r.code, r.setup).line;
      if (!made) throw new Error("This Qixi can't hand out its program for your computer yet. Tell whoever runs it");
      setLine(made);
      copy(made);
    }).catch((e: Error) => setError(plainError(e))).finally(() => setBusy(false));
  };
  return (
    <div className="connect-update">
      {line === undefined
        ? <button type="button" className="mini" disabled={busy} {...(name ? { "aria-label": `Update Connect on ${name}` } : {})} onClick={make}>Update Connect</button>
        : <>
          <CopyLine text={line} label="The line that updates Qixi Connect" copied={copied === line} copy={copy} />
          <span className="muted">Paste it into a terminal on {name ?? "your computer"}. It works once, for 15 minutes, and keeps what was on. Give it to nobody.</span>
        </>}
      {error && <span className="error" role="alert">{error}</span>}
    </div>
  );
}
