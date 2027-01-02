/**
 * The flattened harness drawing (batch 36 Y, Niulang 0235): the Y demo's cable (`y-demo-harness`: J1 with the 8-wire
 * trunk, J2 its first two, J3 the other six) routed as a Y in the ecc83 board-in-enclosure assembly; the Cables row's
 * Harness drawing opens it in a Drawing window: three branches at route.get's lengths, the connector faces, the wire
 * list matching the cable's connectors; P writes the PDF. Everything it made (cable cell, route, drawings, the PDF) is
 * taken out again after, so the other specs see the fixture as it was. Chain E's port: NIULANG_E2E_PORT=5860.
 * Run: cd tests/e2e && NIULANG_E2E_PORT=5860 npx playwright test -c niulang/playwright.config.ts --workers=1 b36-y-harness.spec.ts
 */
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { expect, test } from "@playwright/test";
import { type Actor, connectSession, designFilePlace, type Project, saveProject } from "@zhinu/core";

const PORT = Number(process.env.NIULANG_E2E_PORT ?? 5203);
const RPC = `ws://localhost:${PORT}/rpc`;
const ben: Actor = { kind: "human", id: "Ben" };
const root = () => readFileSync(join(tmpdir(), `niulang-e2e-root-${PORT}`), "utf8").trim();
const ASM = "ecc83-in-enclosure";
const CABLE = "projects/y-harness-demo/y-demo-harness.cell";
const SHOTS = join(import.meta.dirname, "../shots/batch-36/Y-shots");
const TRUNK = ["v12", "gnd_pwr", "v3v3", "gnd", "sda", "scl", "int_n", "rst_n"];
type Call = { call(m: string, p: unknown): Promise<unknown>; close(): void };
const session = async () => (await connectSession(RPC, ben, WebSocket as never, 30_000, { app: "niulang" })) as unknown as Call;

/** The Y demo's cable cell (as batch 32 g5 drew it): J1 (8), J2 (2), J3 (6), each pin labelled with its net. */
function yCable(): Project {
  const conns: [string, string[]][] = [["J1", TRUNK], ["J2", TRUNK.slice(0, 2)], ["J3", TRUNK.slice(2)]];
  const lib = (n: number) => ({ libId: `Connector_Generic:Conn_01x0${n}`, fields: {}, power: "none", unitCount: 1, graphics: [], pinNames: { offset: 0, hidden: false }, pinNumbersHidden: false, pins: Array.from({ length: n }, (_, k) => ({ number: String(k + 1), name: `Pin_${k + 1}`, type: "passive", at: { x: 0, y: k * 10 }, angle: 0, length: 0, hidden: false, nameSize: 1.27, numberSize: 1.27, unit: 0, bodyStyle: 0 })) });
  const libSymbols = Object.fromEntries(conns.map(([, n]) => [`Connector_Generic:Conn_01x0${n.length}`, lib(n.length)]));
  const symbols = conns.map(([ref, n], i) => ({ uuid: `u-${ref}`, libId: `Connector_Generic:Conn_01x0${n.length}`, at: { x: i * 50, y: 0 }, rotation: 0, mirror: null, unit: 1, bodyStyle: 1, fields: { Reference: ref, Value: "Conn" }, fieldStyles: {}, inBom: true, onBoard: true, dnp: false, fieldsAutoplaced: false, annotations: [{ path: "/root", reference: ref, unit: 1 }] }));
  const labels = conns.flatMap(([ref, n], i) => n.map((net, k) => ({ uuid: `l-${ref}-${k}`, kind: "local", text: net, at: { x: i * 50, y: -k * 10 }, angle: 0, size: 1.27 })));
  return {
    schemaVersion: 31, name: "y-demo-harness", rootFile: "y.kicad_sch", warnings: [], provenance: {}, overlays: {}, walkthroughs: {}, knowledge: {}, groups: {}, proposals: {}, comments: {}, sketches: {},
    sheets: { "y.kicad_sch": { file: "y.kicad_sch", uuid: "root", libSymbols, symbols, labels, wires: [], junctions: [], noConnects: [], sheets: [], buses: [], busEntries: [], busAliases: {}, notes: [], paper: { x: 297, y: 210 } } },
  } as unknown as Project;
}

/** The assembly's Drawing view: what of it was there before the test, so after takes out only what the test made (Y review). */
const DRAWING_VIEW = () => join(root(), `projects/ecc83-pp/${ASM}.cell/views/drawing`);
let had: { view: boolean; file: boolean; derived: boolean } = { view: true, file: true, derived: true };

test.beforeEach(async () => {
  const v = DRAWING_VIEW();
  had = { view: existsSync(v), file: existsSync(join(v, "drawings.json")), derived: existsSync(join(v, "derived")) };
  for (const [key, text] of Object.entries(saveProject(yCable()))) {
    const abs = join(root(), CABLE, designFilePlace(key));
    mkdirSync(dirname(abs), { recursive: true });
    writeFileSync(abs, text);
  }
  const c = await session();
  try {
    await c.call("niulang.route.set", {
      assembly: ASM,
      route: {
        title: "Y demo harness", ref: "W1", cable: "y-demo-harness",
        ends: [{ id: "J1", at: { instance: "board", ref: "hole:P5" } }, { id: "J2", at: { instance: "enclosure", ref: "Standoff 1" } }, { id: "J3", at: { instance: "enclosure", ref: "Standoff 4" } }],
        points: [{ id: "split", at: [0, 0, 70] }, { id: "over", at: [-20, 10, 60] }],
        branches: [{ id: "trunk", path: ["J1", "split"] }, { id: "to-j2", path: ["split", "over", "J2"] }, { id: "to-j3", path: ["split", "J3"] }],
        bendRadius: 6, slack: { mm: 40 }, profile: { gauge: "24 AWG" },
      },
    });
  } finally {
    c.close();
  }
});

test.afterEach(async () => {
  const c = await session();
  try {
    const list = (await c.call("niulang.drawing.list", { item: ASM }).catch(() => [])) as { id: string; route?: string }[];
    for (const d of list.filter((x) => x.route)) await c.call("niulang.drawing.edit", { drawing: d.id, remove: true }).catch(() => undefined);
    await c.call("niulang.route.remove", { assembly: ASM, route: "W1" }).catch(() => undefined);
  } finally {
    c.close();
  }
  rmSync(join(root(), CABLE), { recursive: true, force: true });
  rmSync(join(root(), "projects/y-harness-demo"), { recursive: true, force: true });
  for (const ext of ["pdf", "svg", "dxf"]) rmSync(join(root(), `projects/ecc83-pp/${ASM}.cell/views/drawing/derived/harness-ecc83-in-enclosure-w1.${ext}`), { force: true });
  // What the drawings made where nothing was: drawings.json, derived/, or the whole Drawing view.
  const v = DRAWING_VIEW();
  if (!had.view) rmSync(v, { recursive: true, force: true });
  else {
    if (!had.file) rmSync(join(v, "drawings.json"), { force: true });
    if (!had.derived) rmSync(join(v, "derived"), { recursive: true, force: true });
  }
});

test("Niulang: the Cables row's Harness drawing lays the Y harness flat at route.get's lengths, with faces and wire list; P writes the PDF", async ({ page }) => {
  test.setTimeout(180_000);
  await page.addInitScript(() => localStorage.setItem("niulang.theme", "light"));
  await page.goto(`/?item=${ASM}`);
  await expect(page.getByTestId("viewer")).not.toHaveAttribute("data-loaded", "0", { timeout: 60_000 });
  await expect(page.getByTestId("routes-row")).toBeVisible({ timeout: 30_000 });
  await page.getByTestId("route-harness").click();
  const win = page.getByTestId("drawing-window");
  await expect(win).toBeVisible({ timeout: 60_000 });
  await expect(page.getByTestId("drawing-info")).toContainText("flattened harness of W1", { timeout: 30_000 });
  await expect(win.locator('[data-view="harness"]:not(.hit)')).toHaveCount(3);
  await expect(win.locator("svg")).toContainText("WIRE LIST");
  await expect(win.locator("svg")).toContainText("J1 face, 8 contacts");
  await expect(win.locator("svg")).toContainText("J3 face, 6 contacts");

  // The branches are route.get's lengths; the wire list is the cable's connectors' contacts.
  const c = await session();
  const g = (await c.call("niulang.route.get", { assembly: ASM, route: "W1" })) as { routes: { geometry: { branches: { id: string; length: number }[] } }[] };
  const d = (await c.call("niulang.drawing.get", { drawing: "harness-ecc83-in-enclosure-w1" })) as { harness: { branches: { id: string; length: number; drawn: number }[]; wires: { net: string; ends: string[] }[] } };
  c.close();
  for (const b of g.routes[0]!.geometry.branches) {
    const drawn = d.harness.branches.find((x) => x.id === b.id)!;
    expect(drawn.length).toBe(b.length);
    expect(drawn.drawn).toBeCloseTo(b.length, 6);
  }
  expect(d.harness.wires.map((w) => `${w.net} ${w.ends.join(" ")}`)).toEqual(["v12 J1.1 J2.1", "gnd_pwr J1.2 J2.2", "v3v3 J1.3 J3.1", "gnd J1.4 J3.2", "sda J1.5 J3.3", "scl J1.6 J3.4", "int_n J1.7 J3.5", "rst_n J1.8 J3.6"]);
  // The strip says what the window does; Dimension is off on a harness.
  await expect(page.getByTestId("drawing-strip")).toContainText("PDF");
  mkdirSync(SHOTS, { recursive: true });
  await win.screenshot({ path: join(SHOTS, "harness-window.png") });

  await win.click({ position: { x: 4, y: 4 } });
  await page.keyboard.press("p");
  await expect(page.getByTestId("drawing-info")).toContainText(/Wrote projects\/ecc83-pp\/ecc83-in-enclosure\.cell\/views\/drawing\/derived\/harness-ecc83-in-enclosure-w1\.pdf \(PDF, \d+ bytes, A3 .*the W1 harness laid flat, 3 branches, 8 wires/, { timeout: 30_000 });
  const pdf = readFileSync(join(root(), "projects/ecc83-pp", `${ASM}.cell`, "views/drawing/derived/harness-ecc83-in-enclosure-w1.pdf"));
  expect(pdf.subarray(0, 5).toString()).toBe("%PDF-");
  await page.screenshot({ path: join(SHOTS, "harness-in-niulang.png") });
});
