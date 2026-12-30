/** What to do in a browser that nobody has said is its person's yet (Qixi Q0117, Q0290): say yes in an earlier one, or sign in here with one's own account. */
import { type KbsMine, SERVICE_NAME } from "@zhinu/core";
import { useState } from "react";
import { goSignIn } from "../settings/go-sign-in.ts";

const day = (iso: string) => new Date(iso).toLocaleDateString(undefined, { day: "numeric", month: "long" });

/** Where to say yes. Only what this person's page says of their other browsers anyway. */
export function whereToSayYes(kbs: KbsMine | undefined): string {
  const could = (kbs?.newDevices ?? []).filter((d) => d.may).map((d) => `${d.label} (signed in ${day(d.at)})`);
  return `Open Qixi in ${could.length ? could.join(" or ") : "an earlier browser of yours"}, then Your account there, and answer "Yes, mine".`;
}
export const IF_NONE = "If you have none, ask the server admin to sign you out everywhere and to send you a new link. If you are the server admin: on the Server page, sign your old browsers out, then make a link for yourself.";

export function NewHere({ kbs }: { kbs: KbsMine | undefined }) {
  const [error, setError] = useState(""), at = kbs?.provenAt ?? [];
  return (
    <>
      <p>{whereToSayYes(kbs)} {at.length ? "Or sign in here with an account you added before:" : IF_NONE}</p>
      {at.length > 0 && <div className="chat-actions">{at.map((s) => <button key={s} type="button" className="mini" onClick={() => void goSignIn(s, false).then((why) => setError(why ?? ""))}>Sign in with {SERVICE_NAME[s]}</button>)}</div>}
      {error && <p className="error" role="alert">{error}</p>}
    </>
  );
}
