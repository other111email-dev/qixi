/** What the cell's servos turn (Q0066), in the Code window: said before a run, and how the arms do in one. A run that an arm keeps from starting can go without it. */
import { useEffect, useState } from "react";
import type { LiveState, ServoArmView, SessionClient } from "@zhinu/core";
import { toast } from "../table/TableView.tsx";
import type { Live } from "./use-live.ts";

export function ArmLine({ client, state, refused, without }: { client: SessionClient; state: LiveState | null; refused: Live["refused"]; without(paused: boolean): void }) {
  const [servos, setServos] = useState<ServoArmView[]>([]), [wrong, setWrong] = useState<string>(), [sure, setSure] = useState<string>();
  useEffect(() => {
    let live = true, wait: ReturnType<typeof setTimeout> | undefined;
    const read = () => void client.call("arms.get", {}).then((r) => { if (live) (setServos(r.servos.filter((s) => s.arm)), setWrong(undefined)); }, (e: Error) => { if (live) (setServos([]), setWrong(e.message)); });
    read();
    const offs = [client.on("files", read), client.on("opened", read), client.on("txn", () => { clearTimeout(wait); wait = setTimeout(read, 400); })];
    return () => { live = false; clearTimeout(wait); offs.forEach((f) => f()); };
  }, [client]);
  const remove = (ref: string) => {
    if (sure !== ref) return setSure(ref);
    setSure(undefined);
    client.call("arms.set", { ref, arm: null }).then((r) => setServos(r.servos.filter((s) => s.arm)), (e: Error) => toast(e.message));
  };
  if (!servos.length && !wrong && !refused) return null;
  return (
    <div className="code-vars" data-testid="code-arms" aria-label="Arms">
      {wrong && !refused && <span className="warn">{wrong}</span>}
      {servos.map((s) => {
        const arm = state?.parts[s.ref]?.servo?.arm, last = arm && state?.events?.findLast((e) => e.ref === s.ref);
        return (
          <span key={s.ref} className={(!arm && s.broken) || arm?.doing === "stalled" || arm?.doing === "slowed" ? "warn" : undefined} title={s.text}>
            {arm ? <>{s.ref}'s arm: {arm.words}{last && last.text !== arm.words ? `. At ${last.t.toFixed(2)} s it ${last.text}` : ""}</> : s.broken && !refused ? s.text : `${s.ref} turns ${s.title ?? s.arm!.assembly}`}
            {!arm && s.broken && <> <button className="mini" onClick={() => remove(s.ref)} title={`${s.ref} then turns no assembly`}>{sure === s.ref ? "Remove it: sure?" : "Remove"}</button></>}
          </span>
        );
      })}
      {refused && <span className="warn" role="alert">{refused.why} <button className="mini" onClick={() => without(refused.paused)} title="The program and its circuit run; nothing moves the assembly">Play without the arm</button></span>}
    </div>
  );
}
