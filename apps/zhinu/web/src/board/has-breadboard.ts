/** Whether the cell has a breadboard view (batch 47 item 2), as the Workspace lists it; heard again when one is kept or taken away. */
import type { SessionClient } from "@zhinu/core";
import { useEffect, useState } from "react";

export function useHasBreadboard(client: SessionClient | undefined, cell: string | undefined): boolean {
  const [has, setHas] = useState<string>();
  useEffect(() => {
    if (!client || !cell) return;
    let on = true;
    const ask = () => void client.call("cell.items", {}).then((i) => { if (on && i.design.id === cell) setHas(i.views?.includes("breadboard") ? cell : undefined); }, () => undefined);
    ask();
    const offs = [client.on("wiring", (e) => { if (e.cell === cell) ask(); }), client.on("code", ask)];
    return () => { on = false; for (const f of offs) f(); };
  }, [client, cell]);
  return !!cell && has === cell;
}
