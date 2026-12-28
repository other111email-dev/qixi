/**
 * An IC design, a second die and a chiplet package for the Items tests (D0298), made through the
 * session in a throwaway workspace: `amp_core` and `usb_phy` (GF180MCU: a small schematic of
 * transistor stand-ins, and the GF180 demo cell's GDS as their layout, D0249), and `hub_package`
 * (the two dies as parts, decoupling caps and a crystal; a 4-layer board as its substrate).
 * Symbols are stand-ins copied from rc_filter's R and C with new library names: what matters here is
 * what the parts are called, not how they look. Used by the server test and the e2e spec.
 */
import { copyFileSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { writeGds } from "@zhinu/board";
import { gf180DemoLayout } from "@zhinu/board/testing";
import type { LibSymbol, SessionClient } from "@zhinu/core";
import { boardDirOf } from "./cell-views.ts";

const REPO = join(import.meta.dirname, "../../..");

export const ITEMS_DESIGNS = { ic: "amp_core", die: "usb_phy", pkg: "hub_package" } as const;

/** Wait until the design's folder has been saved (autosave), then return it. */
async function folderOf(c: SessionClient): Promise<string> {
  for (let i = 0; i < 200; i++) {
    const f = await c.call("files.list", {});
    if (f.design?.exists) return f.design.dir;
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error("The design was never saved");
}

export async function makeItemsDesigns(c: SessionClient): Promise<{ workspace: string; folders: Record<keyof typeof ITEMS_DESIGNS, string> }> {
  await c.call("cell.open", { id: "fixture/rc_filter" });
  const st = (await c.call("state.get", {}))!;
  const libs = Object.values(st.project.sheets).flatMap((s) => Object.values(s.libSymbols));
  const r = libs.find((l) => l.libId === "Device:R")!;
  const cap = libs.find((l) => l.libId === "Device:C") ?? r;
  const as = (base: LibSymbol, libId: string): LibSymbol => ({ ...base, libId });

  const make = async (name: string, parts: [LibSymbol, string, number][], board: { gds?: true; pcb?: string }) => {
    // One set for everybody on this server (Qixi Q0101): made by the first test that needs it.
    const { there } = await c.call("cell.named", { name });
    if (there) return (await c.call("cell.open", { id: there.cell }), folderOf(c));
    await c.call("cell.create", { name });
    const s = (await c.call("state.get", {}))!;
    let x = 25.4;
    const commands = parts.flatMap(([lib, value, n]) => Array.from({ length: n }, () => ({ type: "symbol.place", args: { sheet: s.project.rootFile, libSymbol: lib, at: { x: (x += 12.7), y: 50.8 }, fields: { Value: value } } })));
    await c.call("dispatch", { commands: commands as never, why: "Items test design (D0298)" });
    const dir = await folderOf(c);
    mkdirSync(boardDirOf(dir), { recursive: true });
    if (board.gds) writeFileSync(join(boardDirOf(dir), `${name}.gds`), writeGds(gf180DemoLayout()).bytes);
    if (board.pcb) copyFileSync(board.pcb, join(boardDirOf(dir), `${name}.kicad_pcb`));
    return dir;
  };
  const nmos = as(r, "GF180:nmos_3p3"), pmos = as(r, "GF180:pmos_3p3"), mim = as(cap, "GF180:mim_cap");
  const ic = await make("amp_core", [[nmos, "nmos_3p3", 4], [pmos, "pmos_3p3", 2], [mim, "mim_cap", 1]], { gds: true });
  const die = await make("usb_phy", [[nmos, "nmos_3p3", 3], [pmos, "pmos_3p3", 3]], { gds: true });
  const pkg = await make("hub_package", [[as(r, "Chiplet:usb_phy"), "usb_phy", 1], [as(r, "Chiplet:amp_core"), "amp_core", 1], [cap, "100n", 3], [as(cap, "Device:Crystal"), "Crystal 12 MHz", 1]], { pcb: join(REPO, "fixtures/board/tiny/tiny.kicad_pcb") });
  const workspace = (await c.call("files.list", {})).workspace!;
  return { workspace, folders: { ic, die, pkg } };
}
