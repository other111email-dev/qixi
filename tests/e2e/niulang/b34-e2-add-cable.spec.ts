/**
 * The Add cable form's cable list (batch 34 e2, k5): a Zhinü cable cell made the way `cell.create` lays it out (its
 * `views/` only, no README of its own) is offered in the form, by its kind (its schematic is a cable's: two connectors
 * wired to each other), and the board, the enclosure and the assembly are not. The cell is taken out again after.
 * Chain B's port: NIULANG_E2E_PORT=5830.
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
const HARNESS = "projects/ecc83-pp/e2e-e2-harness.cell";

/** Two 2-pin connectors, J1.n to J2.n by net labels (vin, gnd): a cable's schematic. */
function harness(): Project {
  const conn = { libId: "Connector_Generic:Conn_01x02", fields: {}, power: "none", unitCount: 1, graphics: [], pinNames: { offset: 0, hidden: false }, pinNumbersHidden: false, pins: ["1", "2"].map((n, k) => ({ number: n, name: `Pin_${n}`, type: "passive", at: { x: 0, y: k * 10 }, angle: 0, length: 0, hidden: false, nameSize: 1.27, numberSize: 1.27, unit: 0, bodyStyle: 0 })) };
  const sym = (ref: string, x: number) => ({ uuid: `u-${ref}`, libId: conn.libId, at: { x, y: 0 }, rotation: 0, mirror: null, unit: 1, bodyStyle: 1, fields: { Reference: ref, Value: "Conn" }, fieldStyles: {}, inBom: true, onBoard: true, dnp: false, fieldsAutoplaced: false, annotations: [{ path: "/root", reference: ref, unit: 1 }] });
  const labels = ["J1", "J2"].flatMap((ref, i) => ["vin", "gnd"].map((net, k) => ({ uuid: `l-${ref}-${k}`, kind: "local", text: net, at: { x: i * 20, y: -k * 10 }, angle: 0, size: 1.27 })));
  return {
    schemaVersion: 27, name: "e2e-e2-harness", rootFile: "s.kicad_sch", warnings: [], provenance: {}, overlays: {}, walkthroughs: {}, knowledge: {}, groups: {}, proposals: {}, comments: {}, sketches: {},
    sheets: { "s.kicad_sch": { file: "s.kicad_sch", uuid: "root", libSymbols: { [conn.libId]: conn }, symbols: [sym("J1", 0), sym("J2", 20)], labels, wires: [], junctions: [], noConnects: [], sheets: [], buses: [], busEntries: [], busAliases: {}, notes: [], paper: { x: 297, y: 210 } } },
  } as unknown as Project;
}

test.beforeEach(() => {
  const abs = join(root(), HARNESS);
  for (const [key, text] of Object.entries(saveProject(harness()))) {
    const f = join(abs, designFilePlace(key));
    mkdirSync(dirname(f), { recursive: true });
    writeFileSync(f, text);
  }
});

test.afterEach(() => {
  rmSync(join(root(), HARNESS), { recursive: true, force: true });
});

test("Niulang: Add cable offers a cable cell without a README, and no boards, parts or assemblies", async ({ page }) => {
  // What the server says the cables are.
  const c = await connectSession(RPC, ben, WebSocket as never, 30_000, { app: "niulang" });
  let cables: { id: string; title: string; dir: string }[];
  let items: { id: string; title: string; dir: string }[];
  try {
    cables = ((await c.call("niulang.route.cables" as never, {} as never)) as unknown as { cables: typeof cables }).cables;
    items = (await c.call("niulang.items.list" as never, {} as never)) as unknown as typeof items;
  } finally {
    c.close();
  }
  expect(cables.map((x) => x.dir)).toContain(HARNESS);

  await page.goto(`/?item=${ASM}`);
  await expect(page.getByTestId("viewer")).not.toHaveAttribute("data-loaded", "0", { timeout: 60_000 });
  await page.getByTestId("route-add").click();
  const pick = page.getByTestId("route-add-cable");
  await expect(pick).toBeVisible({ timeout: 30_000 });
  await expect(pick.locator("option")).toHaveCount(cables.length + 1); // + loose leads
  await expect(pick.locator("option[value='e2e-e2-harness']")).toHaveText("e2e-e2-harness");
  // The fixture's board, enclosure and assembly are not cables.
  const others = items.filter((i) => !cables.some((x) => x.dir === i.dir));
  expect(others.length).toBeGreaterThan(2);
  for (const i of others) await expect(pick.locator(`option[value='${i.id}']`)).toHaveCount(0);
  await pick.selectOption("e2e-e2-harness");
  await expect(pick).toHaveValue("e2e-e2-harness");
  if (process.env.NIULANG_SHOTS) await page.screenshot({ path: `${process.env.NIULANG_SHOTS}/add-cable-list.png` });
  await page.getByRole("button", { name: "Cancel" }).click();
});
