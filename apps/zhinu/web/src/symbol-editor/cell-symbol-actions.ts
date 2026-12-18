/**
 * The Workspace Symbol row's right-click actions (batch 32 g3, D0507): Match the schematic's pins (squares for the
 * pins the schematic exposes that the symbol lacks, in a column beside it; the person moves them), Where it's used,
 * Remove symbol (into the trash, D0327). Through the session's cell.symbol methods.
 */
import { guessPinType, matchCellPins, nextPinNumber, type LibPin, type SessionClient } from "@zhinu/core";

const toast = (text: string): void => void window.dispatchEvent(new CustomEvent("zhinu-toast", { detail: text }));
const itemsChanged = () => window.dispatchEvent(new CustomEvent("zhinu-items-changed"));
const r4 = (v: number) => Math.round(v * 1e4) / 1e4;

export async function matchSchematicPins(client: SessionClient, id: string): Promise<void> {
  try {
    const r = await client.call("cell.symbol", { id });
    if (!r.symbol) return toast(`${r.label} has no symbol yet: Make a symbol… starts one from the schematic's pins.`);
    const m = matchCellPins(r.symbol, r.pins);
    if (!m.onlySchematic.length) return toast(m.onlySymbol.length ? `Every schematic pin is on the symbol; ${m.onlySymbol.join(", ")} ${m.onlySymbol.length > 1 ? "aren't" : "isn't"} on the schematic.` : `The symbol's pins match the schematic: ${m.matched.join(", ")}.`);
    // New squares in a column right of everything drawn, one grid step (2.54 mm) apart.
    const xs = [...r.symbol.pins.map((p) => p.at.x), ...r.symbol.graphics.flatMap((g) => ("a" in g ? [g.a.x, g.b.x] : "pts" in g ? g.pts.map((p) => p.x) : "center" in g ? [g.center.x + g.radius] : "at" in g ? [g.at.x] : []))];
    const x = r4((xs.length ? Math.max(...xs) : 0) + 5.08);
    const pins: LibPin[] = [...r.symbol.pins];
    m.onlySchematic.forEach((name, i) => {
      const type = r.pins.find((p) => p.name === name)?.type ?? guessPinType(name);
      pins.push({ number: nextPinNumber(pins), name, type, at: { x, y: r4(2.54 * (m.onlySchematic.length - 1) / 2 - 2.54 * i) }, angle: 180, length: 0, hidden: false, nameSize: 1.27, numberSize: 1.27, unit: r.symbol!.unitCount > 1 ? 1 : 0, bodyStyle: 1 });
    });
    const s = await client.call("cell.saveSymbol", { id, symbol: { ...r.symbol, pins }, why: "Match the schematic's pins (Workspace)" });
    if (!s.saved) return toast(`Not saved: ${s.checks.filter((c) => !c.ok && c.level === "error").map((c) => c.message).join("; ")}`);
    itemsChanged();
    toast(`Added ${m.onlySchematic.join(", ")} to ${r.label}'s symbol, beside it: open the symbol to place them.`);
  } catch (e) {
    toast((e as Error).message);
  }
}

export async function symbolUsedIn(client: SessionClient, id: string): Promise<void> {
  try {
    const r = await client.call("cell.symbol", { id });
    toast(r.usedIn.length ? `${r.label} is used in the open cell as ${r.usedIn.map((u) => u.reference).join(", ")}.` : `${r.label} isn't used in the open cell.`);
  } catch (e) {
    toast((e as Error).message);
  }
}

export async function removeCellSymbol(client: SessionClient, id: string): Promise<void> {
  try {
    const r = await client.call("cell.removeSymbol", { id, why: "Remove symbol (Workspace)" });
    itemsChanged();
    toast(r.trash ? "Symbol removed: it's in the trash (Restore brings it back)." : "It has no symbol.");
  } catch (e) {
    toast((e as Error).message);
  }
}
