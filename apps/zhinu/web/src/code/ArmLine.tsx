/** What the cell's servos turn (Q0066), in the Code window: said before a run, and how the arms do in one. */
import { useEffect, useState } from "react";
import type { LiveState, ServoArmView, SessionClient } from "@zhinu/core";

export function ArmLine({ client, state }: { client: SessionClient; state: LiveState | null }) {
  const [servos, setServos] = useState<ServoArmView[]>([]);
  useEffect(() => {
    let live = true;
    const read = () => void client.call("arms.get", {}).then((r) => { if (live) setServos(r.servos.filter((s) => s.arm)); }, () => undefined);
    read();
    const offs = [client.on("files", read), client.on("opened", read)];
    return () => { live = false; offs.forEach((f) => f()); };
  }, [client]);
  if (!servos.length) return null;
  return (
    <div className="code-vars" data-testid="code-arms" aria-label="Arms">
      {servos.map((s) => {
        const arm = state?.parts[s.ref]?.servo?.arm, last = arm && state?.events?.findLast((e) => e.ref === s.ref);
        return <span key={s.ref} className={arm?.doing === "stalled" || arm?.doing === "slowed" ? "warn" : undefined} title={s.text}>{arm ? <>{s.ref}'s arm: {arm.words}{last && last.text !== arm.words ? `. At ${last.t.toFixed(2)} s it ${last.text}` : ""}</> : s.missing.some((f) => f.needed) ? s.text : `${s.ref} turns ${s.title ?? "an assembly"}`}</span>;
      })}
    </div>
  );
}
