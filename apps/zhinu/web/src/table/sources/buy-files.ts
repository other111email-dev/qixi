/**
 * The files an order needs, from To buy (Qixi Q0115): each saved with the cell it is of, by the exports that window
 * already has. Nothing is sent anywhere: the person gives them to whom they like.
 */
import { type Actor, type BomPart, connectSession, kbAddress, type SessionClient } from "@zhinu/core";
import { downloadFromKb } from "@qixi/workbench";

/** Niulang's methods on the page's connection (they are not in Zhinü's table of methods). */
const niulang = <T,>(c: SessionClient, method: string, params: object) => c.call(`niulang.${method}` as never, params as never) as Promise<T>;
const cellsOf = (parts: readonly BomPart[]) => [...new Map(parts.filter((p) => p.cell && !p.problem).map((p) => [p.cell!, p])).values()];
/** What worked, and what didn't in the words of whoever refused it. */
async function each(parts: readonly BomPart[], f: (p: BomPart) => Promise<string>): Promise<string> {
  const done: string[] = [], failed: string[] = [];
  for (const p of cellsOf(parts)) await f(p).then((t) => done.push(t), (e: Error) => failed.push(`${p.name}: ${e.message}`));
  if (!done.length && !failed.length) return "Nothing here is still to get";
  return [done.length ? `Saved ${done.join("; ")}.` : "", failed.length ? `Not saved: ${failed.join("; ")}` : ""].filter(Boolean).join(" ");
}

/** The fab files of each board. They are of a connection's open cell, so the boards are opened on one of their own, not in this window. */
export async function saveBoardFiles(client: SessionClient, me: Actor, boards: readonly BomPart[]): Promise<string> {
  const c = await connectSession(`${location.protocol === "https:" ? "wss" : "ws"}://${location.host}${kbAddress("/rpc")}`, me, WebSocket, 30_000, undefined, { scoped: true });
  try {
    return await each(boards, async (p) => {
      await c.call("cell.open", { id: p.cell! });
      const r = await c.call("layout.fab.write", {});
      return `${p.name}: ${r.files.length} files in ${r.dir}${r.warnings.length ? ` (look at: ${r.warnings.join("; ")})` : ""}`;
    });
  } finally {
    c.close();
  }
}

/** A STEP file of each part, and for a part with frames its list of pieces to saw (Niulang 0254). */
export const saveWorkshopFiles = (client: SessionClient, parts: readonly BomPart[]) =>
  each(parts, async (p) => {
    const step = await niulang<{ file: string }>(client, "export.mesh", { item: p.cell, format: "step" });
    downloadFromKb(step.file);
    const list = await niulang<{ lines: { cuts?: unknown[] }[] }>(client, "export.parts", { item: p.cell, write: false });
    if (!list.lines.some((l) => l.cuts?.length)) return `${p.name} (STEP)`;
    const cuts = await niulang<{ file?: string }>(client, "export.parts", { item: p.cell });
    if (cuts.file) downloadFromKb(cuts.file);
    return `${p.name} (STEP and cut list)`;
  });

export const openInSlicer = async (client: SessionClient, p: BomPart) => (await niulang<{ text: string }>(client, "slicer.open", { item: p.cell })).text;
