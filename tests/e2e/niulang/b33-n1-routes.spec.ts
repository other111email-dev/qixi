/**
 * Cable routes in the assembly view (batch 33 n1, Qixi Q0025): a two-wire cable cell (a Zhinü schematic, J1 and J2
 * wired pin to pin) is routed through the session in the ecc83 board-in-enclosure assembly, from the board's hole P5
 * up over a waypoint and down to the enclosure's Standoff 1. Opening the assembly draws it as one tube, and
 * assembly.get answers its length. The cable cell and the route are taken out again after, so the other specs see the
 * fixture as it was. Chain N's port: NIULANG_E2E_PORT=5830.
 */
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { expect, test } from "@playwright/test";
import { type Actor, connectSession, designFilePlace, type Project, saveProject } from "@zhinu/core";
import { HAS_ECC83_BOARD, NO_ECC83_BOARD } from "../standalone.ts";

const PORT = Number(process.env.NIULANG_E2E_PORT ?? 5203);
const RPC = `ws://localhost:${PORT}/rpc`;
const ben: Actor = { kind: "human", id: "Ben" };
const root = () => readFileSync(join(tmpdir(), `niulang-e2e-root-${PORT}`), "utf8").trim();
const ASM = "ecc83-in-enclosure";
const CABLE = "projects/ecc83-pp/e2e-power-lead.cell";

/** A cable cell: two 2-pin connectors, J1.n wired to J2.n by net labels (vin, gnd). */
function cableProject(): Project {
  const libId = "Connector_Generic:Conn_01x02";
  const lib = { libId, fields: {}, power: "none", unitCount: 1, graphics: [], pinNames: { offset: 0, hidden: false }, pinNumbersHidden: false, pins: ["1", "2"].map((n, k) => ({ number: n, name: `Pin_${n}`, type: "passive", at: { x: 0, y: k * 10 }, angle: 0, length: 0, hidden: false, nameSize: 1.27, numberSize: 1.27, unit: 0, bodyStyle: 0 })) };
  const symbols = ["J1", "J2"].map((ref, i) => ({ uuid: `u-${ref}`, libId, at: { x: i * 20, y: 0 }, rotation: 0, mirror: null, unit: 1, bodyStyle: 1, fields: { Reference: ref, Value: "Conn" }, fieldStyles: {}, inBom: true, onBoard: true, dnp: false, fieldsAutoplaced: false, annotations: [{ path: "/root", reference: ref, unit: 1 }] }));
  const labels = ["J1", "J2"].flatMap((ref, i) => ["vin", "gnd"].map((net, k) => ({ uuid: `l-${ref}-${k}`, kind: "local", text: net, at: { x: i * 20, y: -k * 10 }, angle: 0, size: 1.27 })));
  return {
    schemaVersion: 32, name: "e2e-power-lead", rootFile: "w.kicad_sch", warnings: [], provenance: {}, overlays: {}, walkthroughs: {}, knowledge: {}, groups: {}, proposals: {}, comments: {}, sketches: {},
    sheets: { "w.kicad_sch": { file: "w.kicad_sch", uuid: "root", libSymbols: { [libId]: lib }, symbols, labels, wires: [], junctions: [], noConnects: [], sheets: [], buses: [], busEntries: [], busAliases: {}, notes: [], paper: { x: 297, y: 210 } } },
  } as unknown as Project;
}

test.beforeEach(async () => {
  const dir = join(root(), CABLE);
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "README.md"), "---\nid: e2e-power-lead\nkind: cell\nschemaVersion: 3\ntitle: Power lead (routes e2e)\n---\n");
  for (const [key, text] of Object.entries(saveProject(cableProject()))) {
    const abs = join(dir, designFilePlace(key));
    mkdirSync(dirname(abs), { recursive: true });
    writeFileSync(abs, text);
  }
  const c = await connectSession(RPC, ben, WebSocket as never, 30_000, { app: "niulang" });
  try {
    await c.call("niulang.route.set" as never, {
      assembly: ASM,
      route: {
        title: "Power lead", ref: "W1", cable: "e2e-power-lead",
        ends: [{ id: "J1", at: { instance: "board", ref: "hole:P5" } }, { id: "J2", at: { instance: "enclosure", ref: "Standoff 1" } }],
        points: [{ id: "over", at: [0, 0, 60] }],
        branches: [{ id: "lead", path: ["J1", "over", "J2"] }],
        bendRadius: 6,
        profile: { gauge: "22 AWG" },
      },
    } as never);
  } finally {
    c.close();
  }
});

test.afterEach(async () => {
  const c = await connectSession(RPC, ben, WebSocket as never, 30_000, { app: "niulang" });
  try {
    await c.call("niulang.walkthrough.set" as never, { item: ASM, walkthrough: "Cable test", remove: true } as never).catch(() => undefined);
    await c.call("niulang.route.remove" as never, { assembly: ASM, route: "W1" } as never).catch(() => undefined);
  } finally {
    c.close();
  }
  rmSync(join(root(), CABLE), { recursive: true, force: true });
});

test("Niulang: a cable route in the assembly is drawn as a tube, and assembly.get answers its length", async ({ page }) => {
  test.skip(!HAS_ECC83_BOARD, NO_ECC83_BOARD);
  const c = await connectSession(RPC, ben, WebSocket as never, 30_000, { app: "niulang" });
  const a = (await c.call("niulang.assembly.get" as never, { item: ASM } as never)) as { routes?: { route: { ref?: string }; geometry: { length: { length: number }; branches: { conductors: string[] }[] } }[] };
  c.close();
  expect(a.routes?.map((r) => r.route.ref)).toEqual(["W1"]);
  expect(a.routes![0]!.geometry.length.length).toBeGreaterThan(60);
  expect(a.routes![0]!.geometry.branches[0]!.conductors).toEqual(["gnd", "vin"]);

  await page.goto(`/?item=${ASM}`);
  await expect(page.getByTestId("viewer")).not.toHaveAttribute("data-loaded", "0", { timeout: 60_000 });
  await expect.poll(() => page.evaluate(() => (window as unknown as { niulangTest: { routes(): number } }).niulangTest.routes()), { timeout: 30_000 }).toBe(1);
  if (process.env.NIULANG_SHOTS) await page.screenshot({ path: `${process.env.NIULANG_SHOTS}/routes.png` });
});

test("Niulang: a walkthrough shows a cable once its ends are in place; another view that takes the parts brings it back (batch 49 item 9)", async ({ page }) => {
  test.skip(!HAS_ECC83_BOARD, NO_ECC83_BOARD);
  const c = await connectSession(RPC, ben, WebSocket as never, 30_000, { app: "niulang" });
  const call = (m: string, p: object) => c.call(`niulang.${m}` as never, p as never) as Promise<{ views?: { id: string }[]; exploded?: { id: string }[] }>;
  await call("walkthrough.set", { item: ASM, title: "Cable test", steps: [{ parts: ["enclosure"] }, { parts: ["board"] }] });
  const had = (await call("assembly.get", { item: ASM })).exploded?.length ?? 0;
  const tubes = () => page.evaluate(() => (window as unknown as { niulangTest: { routes(): number } }).niulangTest.routes());
  try {
    await page.goto(`/?item=${ASM}`);
    await expect(page.getByTestId("viewer")).not.toHaveAttribute("data-loaded", "0", { timeout: 60_000 });
    await expect.poll(tubes, { timeout: 30_000 }).toBe(1);
    if (!(await page.getByTestId("item-card").count())) await page.getByTestId("item-header").click();
    await page.getByTestId("walkthrough-link").getByRole("button", { name: "Open…" }).click();
    const form = page.getByTestId("walk-form");
    await expect(form.getByText("Step 1 of 2")).toBeVisible();
    await expect.poll(tubes).toBe(0);
    // The exploded view takes the parts while the board still lies beside: the walkthrough ends, the cable is there again.
    await page.keyboard.press("Shift+E");
    await expect(form).toHaveCount(0, { timeout: 20_000 });
    await expect.poll(tubes).toBe(1);
  } finally {
    if (!had) await call("explode", { assembly: ASM, remove: true }).catch(() => undefined);
    c.close();
  }
});
