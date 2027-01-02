/** What a person set for their agents (`rooms.mine`), for the parts of Your account that show it. */
import type { AgentDoor } from "@zhinu/core";
import { useCallback, useEffect, useRef, useState } from "react";
import { plainError } from "../plain-error.ts";
import type { SettingsClient } from "../settings/sections.tsx";

export function useDoor(client: SettingsClient) {
  const [door, setDoor] = useState<AgentDoor>(), [busy, setBusy] = useState(false), [said, setSaid] = useState("");
  const does = (run: () => Promise<unknown>) => {
    setBusy(true);
    // Refused, perhaps since another page changed it: what is shown is what there is now.
    void run().then(() => setSaid(""), (e: Error) => (setSaid(plainError(e)), lookNow.current())).finally(() => setBusy(false));
  };
  const lookNow = useRef<() => Promise<unknown>>(async () => undefined);
  // Where the shared rooms are off, or closed to this person, there is nothing to say here.
  const asked = useRef(0), has = useCallback((d: AgentDoor) => (asked.current++, setDoor(d)), []);
  const look = useCallback(() => { const n = ++asked.current; return client.call("rooms.mine", {}).then((d) => { if (n === asked.current) setDoor(d); }, () => undefined); }, [client]);
  useEffect(() => {
    lookNow.current = look;
    void look();
    window.addEventListener("focus", look);
    // Changed in the room's own menu, on another device, or a key came or went.
    let t: ReturnType<typeof setTimeout> | undefined;
    const off = client.on("rooms", () => { clearTimeout(t); t = setTimeout(look, 300); });
    return () => { clearTimeout(t); off(); window.removeEventListener("focus", look); };
  }, [client, look]);
  return { door, setDoor: has, look, busy, does, said, setSaid };
}
