/** Whether the cell's assembly has a breadboard (batch 47 item 2), and `made`: parts placed by hand too, which Niulang builds and the layout window shows too; heard again when one is kept or taken away. */
import type { SessionClient } from "@zhinu/core";
import { useEffect, useState } from "react";

const NONE = { has: false, made: false };

export function useHasBreadboard(client: SessionClient | undefined, cell: string | undefined): { has: boolean; made: boolean } {
  const [has, setHas] = useState<{ cell: string; has: boolean; made: boolean }>();
  useEffect(() => {
    if (!client || !cell) return;
    let on = true;
    const ask = () => void client.call("cell.items", {}).then((i) => { if (on && i.design.id === cell) setHas({ cell, has: !!i.views?.includes("breadboard"), made: !!i.views?.includes("assembly") }); }, () => undefined);
    ask();
    const offs = [client.on("wiring", (e) => { if (e.cell === cell) ask(); }), client.on("code", ask), client.on("kbChanged", (e) => { if (e.paths.some((p) => /(^|\/)views\/assembly\//.test(p))) ask(); })];
    return () => { on = false; for (const f of offs) f(); };
  }, [client, cell]);
  return cell && has?.cell === cell ? has : NONE;
}
