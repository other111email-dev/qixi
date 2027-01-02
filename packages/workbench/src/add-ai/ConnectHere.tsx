/** A computer of one's own in Your account (Qixi Q0571): Antigravity on or off there, and its update. */
import type { AiProgram, SessionClient } from "@zhinu/core";
import { useState } from "react";
import type { AiRow } from "../account/ais.ts";
import { plainError } from "../plain-error.ts";
import { ALLOW_ANTIGRAVITY, copyText } from "./connect-line.ts";
import { CopyLine, UpdateConnect } from "./UpdateConnect.tsx";

export function ConnectHere({ client, id, at, done }: { client: Pick<SessionClient, "call">; id: string; at: NonNullable<AiRow["computer"]>; done(programs: AiProgram[]): void }) {
  const [busy, setBusy] = useState(false), [error, setError] = useState(""), [copied, setCopied] = useState(false), [wants, setWants] = useState(false);
  const turn = (on: boolean) => {
    setWants(on);
    setBusy(true);
    client.call("ai.program.antigravity", { id, on }).then((r) => (setError(""), done(r.programs)), (e: Error) => setError(plainError(e))).finally(() => setBusy(false));
  };
  const on = at.antigravity === "on";
  return (
    <>
      {at.update !== undefined && <>
        {at.update && <p className="muted account-what">{at.update}</p>}
        <UpdateConnect client={client} name={at.name} />
      </>}
      {at.antigravity && <div className="account-door" role="radiogroup" aria-label={`Antigravity on ${at.name}`}>
        <span>Antigravity</span>
        <span className="account-door-chips">{[false, true].map((x) => <button key={String(x)} type="button" role="radio" aria-checked={x === on} disabled={busy} className={x === on ? "chip on" : "chip"} onClick={() => (x !== on || at.antigravity === "asks") && turn(x)}>{x ? "On" : "Off"}</button>)}</span>
      </div>}
      {at.antigravity === "asks" && wants && <>
        <p role="status">{at.name} has to say yes once. Type this in a terminal there:</p>
        <CopyLine text={ALLOW_ANTIGRAVITY} label="The command that allows Antigravity" copied={copied} copy={(t) => copyText(t, () => (setCopied(true), setError("")), setError)} />
      </>}
      {error && <p className="error" role="alert">{error}</p>}
    </>
  );
}
