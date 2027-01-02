/**
 * The Cables row (batch 33 n2, Qixi Q0025 §11–14): the ecc83 board-in-enclosure with a two-wire lead routed from the
 * board's hole P5 over a waypoint to the enclosure's Standoff 1, its cable cell placed as W1 on a system sheet whose
 * Cable_Length is too short. The row shows the length; Check length brings the card; Keep writes the new length into
 * W1's field on the system sheet (through Zhinü's command); Move points shows the waypoint as a handle and a drag
 * re-fits and stores the route. Everything made is taken out again after (afterEach), so the other specs see the
 * fixture as it was. Chain N's port: NIULANG_E2E_PORT=5830.
 */
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { expect, test } from "@playwright/test";
import { type Actor, connectSession, designFilePlace, type Project, saveProject } from "@zhinu/core";

const PORT = Number(process.env.NIULANG_E2E_PORT ?? 5203);
const RPC = `ws://localhost:${PORT}/rpc`;
const ben: Actor = { kind: "human", id: "Ben" };
const root = () => readFileSync(join(tmpdir(), `niulang-e2e-root-${PORT}`), "utf8").trim();
const ASM = "ecc83-in-enclosure";
const CABLE = "projects/ecc83-pp/e2e-n2-lead.cell";
const SYSTEM = "projects/ecc83-pp/e2e-n2-system.cell";
type Hooks = { niulangTest: { routes(): number; routeHandles(): number; project(p: [number, number, number]): { x: number; y: number } } };

function sheet(name: string, symbols: unknown[], labels: unknown[], libs: Record<string, unknown>): Project {
  return {
    schemaVersion: 27, name, rootFile: "s.kicad_sch", warnings: [], provenance: {}, overlays: {}, walkthroughs: {}, knowledge: {}, groups: {}, proposals: {}, comments: {}, sketches: {},
    sheets: { "s.kicad_sch": { file: "s.kicad_sch", uuid: "root", libSymbols: libs, symbols, labels, wires: [], junctions: [], noConnects: [], sheets: [], buses: [], busEntries: [], busAliases: {}, notes: [], paper: { x: 297, y: 210 } } },
  } as unknown as Project;
}
const sym = (ref: string, libId: string, fields: Record<string, string>, x = 0) => ({ uuid: `u-${ref}`, libId, at: { x, y: 0 }, rotation: 0, mirror: null, unit: 1, bodyStyle: 1, fields: { Reference: ref, Value: ref, ...fields }, fieldStyles: {}, inBom: true, onBoard: true, dnp: false, fieldsAutoplaced: false, annotations: [{ path: "/root", reference: ref, unit: 1 }] });

function writeCell(dir: string, id: string, title: string, p: Project) {
  const abs = join(root(), dir);
  mkdirSync(abs, { recursive: true });
  writeFileSync(join(abs, "README.md"), `---\nid: ${id}\nkind: cell\nschemaVersion: 3\ntitle: ${title}\n---\n`);
  for (const [key, text] of Object.entries(saveProject(p))) {
    const f = join(abs, designFilePlace(key));
    mkdirSync(dirname(f), { recursive: true });
    writeFileSync(f, text);
  }
}

test.beforeEach(async () => {
  const conn = { libId: "Connector_Generic:Conn_01x02", fields: {}, power: "none", unitCount: 1, graphics: [], pinNames: { offset: 0, hidden: false }, pinNumbersHidden: false, pins: ["1", "2"].map((n, k) => ({ number: n, name: `Pin_${n}`, type: "passive", at: { x: 0, y: k * 10 }, angle: 0, length: 0, hidden: false, nameSize: 1.27, numberSize: 1.27, unit: 0, bodyStyle: 0 })) };
  const labels = ["J1", "J2"].flatMap((ref, i) => ["vin", "gnd"].map((net, k) => ({ uuid: `l-${ref}-${k}`, kind: "local", text: net, at: { x: i * 20, y: -k * 10 }, angle: 0, size: 1.27 })));
  writeCell(CABLE, "e2e-n2-lead", "Lead (n2 e2e)", sheet("e2e-n2-lead", [sym("J1", conn.libId, {}), sym("J2", conn.libId, {}, 20)], labels, { [conn.libId]: conn }));
  const block = { libId: "Zhinu:Cable", fields: {}, power: "none", unitCount: 1, graphics: [], pinNames: { offset: 0, hidden: false }, pinNumbersHidden: false, pins: [] };
  writeCell(SYSTEM, "e2e-n2-system", "System (n2 e2e)", sheet("e2e-n2-system", [sym("W1", block.libId, { Zhinu_Item: `${CABLE}/views/schematic`, Cable_Length: "40 mm" })], [], { [block.libId]: block }));
  const c = await connectSession(RPC, ben, WebSocket as never, 30_000, { app: "niulang" });
  try {
    await c.call("niulang.route.set" as never, {
      assembly: ASM,
      route: {
        title: "Lead", ref: "W1", cable: "e2e-n2-lead",
        ends: [{ id: "J1", at: { instance: "board", ref: "hole:P5" } }, { id: "J2", at: { instance: "enclosure", ref: "Standoff 1" } }],
        points: [{ id: "over", at: [0, 0, 60] }],
        branches: [{ id: "lead", path: ["J1", "over", "J2"] }],
        bendRadius: 6, slack: { mm: 20 }, profile: { gauge: "22 AWG" },
      },
    } as never);
  } finally {
    c.close();
  }
});

test.afterEach(async () => {
  const c = await connectSession(RPC, ben, WebSocket as never, 30_000, { app: "niulang" });
  try {
    await c.call("niulang.route.remove" as never, { assembly: ASM, route: "W1" } as never).catch(() => undefined);
  } finally {
    c.close();
  }
  rmSync(join(root(), CABLE), { recursive: true, force: true });
  rmSync(join(root(), SYSTEM), { recursive: true, force: true });
});

test("Niulang: the Cables row shows the length, Check length → Keep writes W1's Cable_Length, a waypoint drags", async ({ page }) => {
  await page.goto(`/?item=${ASM}`);
  await expect(page.getByTestId("viewer")).not.toHaveAttribute("data-loaded", "0", { timeout: 60_000 });
  const row = page.getByTestId("routes-row");
  await expect(row).toBeVisible({ timeout: 30_000 });
  await expect(page.getByTestId("route-length")).toHaveText(/^\d+\.\d mm$/);
  const before = Number(await page.getByTestId("route-length").getAttribute("data-value"));

  await page.getByTestId("route-check-length").click();
  const card = page.getByTestId("length-card");
  await expect(card).toContainText(/W1 Cable_Length 40 mm → \d+ mm/, { timeout: 30_000 });
  if (process.env.NIULANG_SHOTS) await page.screenshot({ path: `${process.env.NIULANG_SHOTS}/length-card.png` });
  await page.getByTestId("length-keep").click();
  await expect(card).toHaveCount(0, { timeout: 30_000 });
  const proposed = Math.ceil((before - 1e-9) / 10) * 10;
  await expect.poll(() => readFileSync(join(root(), SYSTEM, "views/schematic/schematic.jsonl"), "utf8"), { timeout: 15_000 }).toContain(`"Cable_Length":"${proposed} mm"`);

  // Move points: the waypoint is a handle; drag it 60 px up, the route re-fits and is stored.
  await page.getByTestId("route-move").click();
  await expect.poll(() => page.evaluate(() => (window as unknown as Hooks).niulangTest.routeHandles())).toBe(1);
  const box = (await page.getByTestId("viewer").boundingBox())!;
  const q = await page.evaluate(() => (window as unknown as Hooks).niulangTest.project([0, 0, 60]));
  const at = { x: box.x + q.x, y: box.y + q.y };
  await page.mouse.move(at.x, at.y);
  await page.mouse.down();
  await page.mouse.move(at.x + 10, at.y - 30, { steps: 5 });
  await page.mouse.move(at.x + 20, at.y - 60, { steps: 5 });
  await page.mouse.up();
  await expect.poll(async () => Number(await page.getByTestId("route-length").getAttribute("data-value")), { timeout: 30_000 }).not.toBeCloseTo(before, 1);
  if (process.env.NIULANG_SHOTS) await page.screenshot({ path: `${process.env.NIULANG_SHOTS}/routes-row.png` });
});
