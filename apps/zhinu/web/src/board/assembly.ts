/** The assembly Niulang built for a cell, read for looking only (Q0072), and again when a file of it or of its parts changes. */
import type { AssemblyView, OpenAnswer } from "@niulang/core";
import { noteMeshes } from "@qixi/view3d/meshes-known";
import { shownOf } from "@qixi/view3d/open-view";
import { inView, type SessionClient } from "@zhinu/core";
import { useEffect, useState } from "react";
import { niulangCell } from "../other-app.ts";

export interface ShownAssembly extends Pick<ReturnType<typeof shownOf>, "bodies" | "plates"> {
  /** Niulang's id of the cell, which a run names its assembly by. */
  id: string;
  instances: AssemblyView["instances"];
  /** Each shape's STEP and its hash: another file under the same name is another shape. */
  meshes: OpenAnswer["meshes"];
  routes: { id: string; branches: NonNullable<AssemblyView["routes"]>[number]["geometry"]["branches"]; joints: NonNullable<AssemblyView["routes"]>[number]["geometry"]["joints"] }[];
}

/** How long files settle before it is read again (ms): one save writes several. */
const SETTLE_MS = 400;

export async function readAssembly(client: Pick<SessionClient, "call">, folders: readonly string[]): Promise<ShownAssembly | null> {
  const id = await niulangCell(client, { folders });
  if (!id) return null;
  const o = (await client.call("niulang.open" as never, { item: id } as never)) as unknown as OpenAnswer;
  if (!o.assembly) return null;
  noteMeshes(o.meshes);
  const { bodies, plates } = shownOf(o.assembly.instances);
  return { id, instances: o.assembly.instances, bodies, plates, meshes: o.meshes, routes: (o.assembly.routes ?? []).map((r) => ({ id: r.route.id, branches: r.geometry.branches, joints: r.geometry.joints })) };
}

/** Whether what `kbChanged` says can change the picture; `dirs`: the folders of the parts in it. */
export function mayMove(c: { paths: readonly string[]; items: { created: readonly string[] } }, dirs: readonly string[]): boolean {
  // A project moved away and back can be named by its cells only (Windows, macOS), not by the views in it.
  return !!c.items.created.length || c.paths.some((p) => inView(p, "assembly") || dirs.some((d) => p === d || p.startsWith(`${d}/`) || d.startsWith(`${p}/`)));
}

/** `assembly`: undefined while it is read, null where there is none. `missing`: why its parts aren't shown, in words. */
export function useAssembly(client: SessionClient, folders: readonly string[] | undefined): { assembly: ShownAssembly | null | undefined; missing?: string } {
  const [got, setGot] = useState<{ key: string; assembly: ShownAssembly | null; missing?: string }>();
  const key = folders?.join("|") ?? "";
  useEffect(() => {
    if (!key) return;
    let on = true, n = 0, shown = "", dirs: string[] = [], wait: ReturnType<typeof setTimeout> | undefined;
    const read = async () => {
      const mine = ++n;
      try {
        const a = await readAssembly(client, key.split("|"));
        if (!on || mine !== n) return;
        dirs = a?.instances.flatMap((i) => (i.view.dir ? [i.view.dir] : [])) ?? [];
        // The same shapes in the same places: nothing is drawn anew.
        const now = JSON.stringify(a);
        if (now !== shown) setGot({ key, assembly: a });
        shown = now;
      } catch (e) {
        if (!on || mine !== n) return;
        const why = e instanceof Error ? e.message : String(e);
        shown = "";
        setGot({ key, assembly: null, missing: /\badd-on\b/.test(why) ? "Its mechanical parts come from Niulang's add-on, which is off (Settings → Add-ons)." : /^Unknown method/.test(why) ? "Its mechanical parts come from Niulang, which this server doesn't have." : `Its mechanical parts couldn't be read: ${why}` });
      }
    };
    void read();
    const off = client.on("kbChanged", (c) => {
      if (!mayMove(c, dirs)) return;
      clearTimeout(wait);
      wait = setTimeout(() => void read(), SETTLE_MS);
    });
    // Niulang's add-on turned on or off meanwhile.
    const offOn = client.on("features", () => void read());
    return () => { on = false; clearTimeout(wait); off(); offOn(); };
  }, [client, key]);
  if (!key) return { assembly: null };
  return got?.key === key ? got : { assembly: undefined };
}
