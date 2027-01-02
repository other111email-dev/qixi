/**
 * A datasheet becomes a part family (batch 18 item 9, D0386, D0387): an agent reads the made-up passive datasheet
 * (fixtures/datasheets/ZRC_L.pdf, by its path: the workspace keeps a copy) and proposes the family; in the library
 * view the person sees the proposal (Place off), the short rules line, the card's MPN and rating for the point,
 * opens the kept datasheet in the PDF tab, keeps the family and places it. The family cell is the one the server
 * test builds (packages/server/src/datasheet-family.test.ts), read from there so both stay the same.
 * Written in the daytime of batch 18, run at the merge.
 */
import { join } from "node:path";
import { expect, test } from "@playwright/test";
import { type Actor, connectSession, type SessionClient } from "@zhinu/core";

const RPC = `ws://localhost:${process.env["ZHINU_E2E_PORT"] ?? 5190}/rpc`;
const ben: Actor = { kind: "human", id: "Ben" };
const agent: Actor = { kind: "agent", id: "e2e-family-agent", model: "claude-opus-5-5", provider: "anthropic", onBehalfOf: "Ben" };
const REPO = join(import.meta.dirname, "../..");
const symbols = async (c: SessionClient) => Object.values((await c.call("state.get", {}))!.project.sheets).flatMap((d) => d.symbols);

/** The family as the agent writes it after reading ZRC_L.pdf (a short version of the server test's). */
function family() {
  const sizes = ["0402", "0603", "0805"];
  const t1: Record<string, [number, number, number, number, number, number]> = { "0402": [1.0, 0.05, 0.5, 0.05, 0.25, 0.1], "0603": [1.6, 0.1, 0.8, 0.1, 0.25, 0.15], "0805": [2.0, 0.1, 1.25, 0.1, 0.35, 0.2] };
  const r3 = (v: number) => Math.round(v * 1000) / 1000;
  const dims = (k: string) => { const [L, Lt, W, Wt, T, Tt] = t1[k]!; return [{ symbol: "L", min: r3(L - Lt), nom: L, max: r3(L + Lt) }, { symbol: "W", min: r3(W - Wt), nom: W, max: r3(W + Wt) }, { symbol: "T", min: r3(T - Tt), max: r3(T + Tt) }]; };
  const max5: Record<string, string> = { "0402": "22M", "0603": "22M", "0805": "100M" };
  return {
    name: "ZRC_L_E2E", kind: "resistor", implements: [{ library: "generic", cell: "R" }],
    description: "Zhinu Test Passives ZRC_L thick film chip resistors (e2e copy).",
    parameters: {
      package: { type: "choice", choices: sizes, default: "0603" },
      tolerance: { type: "choice", choices: ["5", "1"], unit: "%", default: "1", field: "Tolerance", labels: { "5": "5 % (J)", "1": "1 % (F)" } },
      reel: { type: "choice", choices: ["7", "13"], unit: "in", default: "7" },
      value: { type: "range", min: "1", max: "100M", unit: "Ω", default: "10k", field: "Value" },
    },
    constraints: [
      ...sizes.map((k) => ({ expr: `package != "${k}" or (tolerance == "5" and value <= ${max5[k]}) or (tolerance == "1" and value <= 10M)`, message: `${k}: 5 % 1 Ω – ${max5[k]}Ω, 1 % 1 Ω – 10 MΩ`, ref: { page: 2 } })),
      { expr: `tolerance != "5" or value in E24`, message: "5 % comes in E24 values only", ref: { page: 2 } },
      { expr: `value in E24 or value in E96`, message: "Values are E24 or E96", ref: { page: 2 } },
    ],
    mpn: {
      template: "RC{package}{tol}{packing}-{reel}{value}L",
      fields: { tol: { from: ["tolerance"], codes: { "5": "J", "1": "F" } }, packing: { from: ["package"], codes: { "*": "R" } }, reel: { from: ["reel"], codes: { "7": "07", "13": "13" } }, value: { from: ["value"], format: "rkm" } },
      examples: [{ inputs: { package: "0402", tolerance: "5", value: "100k", reel: "7" }, mpn: "RC0402JR-07100KL" }],
    },
    data: {
      columns: [{ name: "power", label: "Rated power" }, { name: "voltage", label: "Max working voltage" }],
      rows: sizes.map((k, i) => ({ when: { package: k }, values: { power: ["1/16 W", "1/10 W", "1/8 W"][i]!, voltage: ["50 V", "75 V", "150 V"][i]! }, ref: { page: 2 } })),
    },
    views: { footprint: { byPackage: Object.fromEntries(sizes.map((k) => [k, { footprint: `Resistor_SMD:R_${k}_${{ "0402": "1005", "0603": "1608", "0805": "2012" }[k]}Metric` }])), generator: { id: "zhinu.ipc7351b", version: 1, settings: { packages: Object.fromEntries(sizes.map((k) => [k, { dims: dims(k), package: `R${k}`, layout: { family: "chip" } }])) } } } },
    sourcing: { manufacturer: "Zhinu Test Passives" },
  };
}

test("library: a family proposed from a datasheet is reviewed, kept and placed", async ({ page }) => {
  test.setTimeout(120_000);
  const c = await connectSession(RPC, ben, WebSocket as never);
  const a = await connectSession(RPC, agent, WebSocket as never);
  try {
    const made = await c.call("cell.create", { name: "family-e2e" });
    await c.call("libraries.create", { name: "family-e2e", title: "Families from datasheets (test data)" }).catch(() => undefined);
    await c.call("dispatch", { commands: { type: "libraries.setStack", args: { stack: [{ library: "family-e2e", policy: "prefer" }, { library: "generic", policy: "fallback" }] } } });
    // The agent's calls: read by path (outside the workspace), then propose.
    await a.call("datasheet.read", { path: join(REPO, "fixtures/datasheets/ZRC_L.pdf"), mpn: "ZRC_L", manufacturer: "Zhinu Test Passives" });
    const p = await a.call("datasheet.family.propose", { mpn: "ZRC_L", library: "family-e2e", cell: family() });
    expect(p.cell.proposal?.status).toBe("proposed");

    await page.goto(`/?design=${encodeURIComponent(made.designId)}`);
    await expect(page.locator(".conn-live")).toBeVisible();
    await expect(page.locator("canvas.viewer").first()).toHaveAttribute("data-view", /scale/);
    await page.getByRole("button", { name: "Library", exact: true }).click();
    const lib = page.getByLabel("Library view");
    const col = (name: string) => lib.getByLabel(name, { exact: true });
    const inputs = lib.getByLabel("Inputs", { exact: true });
    const info = lib.getByLabel("Part info");
    const facts = info.getByLabel("Function");
    const place = lib.getByRole("button", { name: "Place with these inputs", exact: true });
    await col("Library").locator('[data-library="family-e2e"]').click();
    await col("Cell").locator('[data-cell="ZRC_L_E2E"]').click();

    // The proposal: its checks, Place off until kept.
    const note = info.getByRole("note", { name: "Proposal" });
    await expect(note).toContainText("Proposed by");
    await expect(note).toContainText("MPN RC0402JR-07100KL");
    await expect(place).toBeDisabled();

    // Labels on the chips; the rules in one short line; the card's MPN and rating for the point.
    const tol = inputs.getByRole("group", { name: "tolerance" });
    await inputs.getByRole("group", { name: "Package" }).getByRole("button", { name: "0402", exact: true }).click();
    await tol.getByRole("button", { name: "5 % (J)" }).click();
    await inputs.getByLabel("value", { exact: true }).fill("100k");
    await expect(inputs.getByLabel("Rules")).toContainText("5 rules ✓");
    await expect(facts.locator('[data-fact="mpn"]')).toContainText("RC0402JR-07100KL");
    await expect(facts.locator('[data-fact="rating"]')).toContainText("1/16 W, 50 V");
    await inputs.getByLabel("value", { exact: true }).fill("4.75k");
    await expect(inputs.getByRole("alert")).toContainText("5 % comes in E24 values only.");
    await expect(inputs.getByLabel("Rules")).toContainText("· 1 ✕");
    await inputs.getByLabel("value", { exact: true }).fill("100k");
    if (process.env.ZHINU_SHOT) await lib.screenshot({ path: process.env.ZHINU_SHOT.replace(/\.png$/, "-family-proposal.png") });

    // The datasheet opens from the workspace's copy (not the design's folder).
    await lib.locator('[data-view="datasheet"]').click();
    await expect(lib.getByLabel("Datasheet links")).toContainText("the copy kept here");
    await lib.getByRole("button", { name: "Maker's PDF" }).click();
    await expect(page.locator(".pdfViewer .page").first()).toBeVisible({ timeout: 20_000 });
    await expect(page.getByText("as a PDF here")).toHaveCount(0);
    await page.getByRole("button", { name: "Library", exact: true }).click();

    // Keep: the note goes, Place comes on, a placed part carries the MPN.
    await col("Library").locator('[data-library="family-e2e"]').click();
    await col("Cell").locator('[data-cell="ZRC_L_E2E"]').click();
    await info.getByRole("note", { name: "Proposal" }).getByRole("button", { name: "Keep" }).click();
    await expect(info.getByRole("note", { name: "Proposal" })).toHaveCount(0);
    await inputs.getByRole("group", { name: "Package" }).getByRole("button", { name: "0402", exact: true }).click();
    await inputs.getByRole("group", { name: "tolerance" }).getByRole("button", { name: "5 % (J)" }).click();
    await inputs.getByLabel("value", { exact: true }).fill("100k");
    await expect(place).toBeEnabled();
    await place.click();
    const box = (await page.locator("canvas.viewer").first().boundingBox())!;
    const spot = { x: box.x + Math.min(200, box.width / 2), y: box.y + Math.min(160, box.height / 2) };
    await page.mouse.move(spot.x, spot.y);
    await page.evaluate(() => new Promise((res) => requestAnimationFrame(() => requestAnimationFrame(res))));
    await page.mouse.click(spot.x, spot.y);
    await expect.poll(async () => (await symbols(c)).find((s) => s.fields["MPN"])?.fields["MPN"]).toBe("RC0402JR-07100KL");
  } finally {
    a.close();
    c.close();
  }
});
