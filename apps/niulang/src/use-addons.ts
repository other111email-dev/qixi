import { useEffect, useState } from "react";
import type { NiulangClient } from "./session.ts";

/** The add-ons on in the session (features.list), live. */
export function useAddons(client: NiulangClient): string[] {
  const [on, setOn] = useState<string[]>([]);
  useEffect(() => {
    let live = true;
    client.call("features.list", {}).then((f) => live && setOn(f.on), () => undefined);
    const off = client.on("features", (f) => setOn(f.on));
    return () => { live = false; off(); };
  }, [client]);
  return on;
}
