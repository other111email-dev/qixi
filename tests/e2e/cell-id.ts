/**
 * A KiCad file (`fixture/…`, `demo/…`) is a cell of its own from its first edit on, and has the cell's id from then on
 * (Qixi Q0084). The specs share one server, so whether an earlier one has edited it isn't known here: both names are
 * that same cell.
 *
 * The cell is named after the KiCad file, not after its folder, with a number when the name is taken: a copy of the
 * ecc83 demo (demos.ts) is `ecc83-pp`, `ecc83-pp (2)`, … in the order they were first edited. Which one it is only the
 * server knows, so for those ask it: `expectCell`, `cellIdNow`.
 */
import { expect, type Page } from "@playwright/test";
import { connectSession } from "@zhinu/core";

const OLD = /^(?:demo|fixture)\//, NUMBERED = /^demo\/ecc83/;
/** The names cell `id` may have: as given, and once it is kept. */
export const cellIds = (id: string): string[] => [id, ...(OLD.test(id) && !NUMBERED.test(id) ? [id.split("/").pop()!] : [])];
/** A selector for what is about cell `id`: byCell("data-design", "fixture/rc_filter"). */
export const byCell = (attr: string, id: string): string => `:is(${cellIds(id).map((x) => `[${attr}="${x}"]`).join(", ")})`;
/** For toMatch / toHaveAttribute. */
export const cellIdRe = (id: string): RegExp => new RegExp(`^(?:${cellIds(id).map((x) => x.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|")})$`);

const RPC = `ws://localhost:${process.env["ZHINU_E2E_PORT"] ?? 5190}/rpc`;
/** The id the KiCad file `id` has now, by the server's own list (its folder says which file it is); any other id as given. */
export async function cellIdNow(id: string, rpc = RPC): Promise<string> {
  if (!OLD.test(id)) return id;
  const [kind, name] = id.split("/") as [string, string];
  const file = new RegExp(`/${kind === "demo" ? "demos[^/]*" : "fixtures/kicad"}/${name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`);
  const c = await connectSession(rpc, { kind: "agent", id: "e2e-cell-id", model: "test-model", provider: "playwright (not an AI)", onBehalfOf: "Ben" }, WebSocket as never);
  try {
    const found = (await c.call("cells.list", {})).filter((d) => d.folders?.some((f) => file.test(f.replace(/\\/g, "/"))));
    if (found.length !== 1) throw new Error(`${id}: ${found.length} cells of that file (${found.map((d) => d.id).join(", ")})`);
    return found[0]!.id;
  } finally {
    c.close();
  }
}
/** The page has cell `id` open: its root carries exactly the id the server gives that cell now. */
export async function expectCell(page: Page, id: string, timeout = 15_000, rpc = RPC) {
  await expect.poll(async () => {
    const shown = await page.locator(".app").first().getAttribute("data-design", { timeout: 1000 }).catch(() => undefined);
    return shown && shown === (await cellIdNow(id, rpc)) ? id : `${shown}`;
  }, { timeout }).toBe(id);
}
