/**
 * Settings → Symbol style (batch 14 item 19, D0331), the shape Ben was shown on 2026-11-27: ANSI / IEC
 * chips for the person, the rail drawing, exceptions per part kind, and the open design's own style
 * with one "Switch this design" (`libraries.setStyle`, one undo step; wires stay on their pins).
 * Ben, 2026-11-27: "let's do that, ansi and iec for now, also check jis, gb if differ" (JIS C 0617 and
 * GB/T 4728 follow IEC 60617, so IEC covers them; symbol-style.ts).
 */
import { librariesOf, type RegionStyle, type RailStyle, type SymbolStyle } from "@zhinu/core";
import { Setting } from "@qixi/workbench";
import { useZhinu } from "./context.tsx";

const toast = (text: string) => window.dispatchEvent(new CustomEvent("zhinu-toast", { detail: text }));
/** The kinds whose drawing differs by style in the generic library. */
const PARTS: [string, string][] = [["resistor", "Resistors"], ["potentiometer", "Potentiometers"], ["capacitor", "Polarised capacitors"], ["fuse", "Fuses"], ["source", "Sources"], ["switch", "Switches"]];

function Chips<T extends string>({ value, options, onPick, label }: { value: T | undefined; options: [T, string][]; onPick: (v: T | undefined) => void; label: string }) {
  return (
    <span className="settings-control" role="group" aria-label={label}>
      {options.map(([v, text]) => <button key={v} type="button" className={`chip${value === v ? " on" : ""}`} aria-pressed={value === v} onClick={() => onPick(v)}>{text}</button>)}
    </span>
  );
}

export function SymbolStyleSettings() {
  const z = useZhinu();
  const mine: SymbolStyle = z.prefs.symbolStyle ?? {};
  const setMine = (s: SymbolStyle) => z.setPrefs({ symbolStyle: s });
  const design = z.project ? librariesOf(z.project).style : undefined;
  const client = z.src.client;
  const REGION: [RegionStyle, string][] = [["ansi", "ANSI (US)"], ["iec", "IEC (Europe, Asia)"]];
  const switchDesign = (style: SymbolStyle) => {
    if (!client || !z.project) return toast("Open a cell first.");
    client.call("dispatch", { commands: { type: "libraries.setStyle", args: { style, switch: true, adopt: true } } as never, why: `switched ${z.project.name}'s symbols to ${style.symbols ?? "the default"} style` })
      .then(() => toast("This cell's symbols switched (one undo step). Wires stay on their pins."), (e: Error) => toast(e.message));
  };
  return (
    <>
      <Setting id="symbol-style" label="Symbol style" scope="person" hint="For parts placed from Zhinü's generic library, by you or your agent. JIS (Japan) and GB (China) draw IEC's symbols.">
        <Chips label="Symbol style" value={mine.symbols ?? "ansi"} options={REGION} onPick={(v) => setMine({ ...mine, ...(v ? { symbols: v } : {}) })} />
      </Setting>
      <Setting id="rail-style" label="Supply rails drawn as" scope="person" hint="House style, not region: ground, earth and chassis have their own symbols.">
        <Chips<RailStyle> label="Supply rails drawn as" value={mine.rails ?? "arrow"} options={[["arrow", "arrow"], ["bar", "bar"]]} onPick={(v) => setMine({ ...mine, ...(v ? { rails: v } : {}) })} />
      </Setting>
      {PARTS.map(([kind, name]) => (
        <Setting key={kind} id={`symbol-style-${kind}`} label={name} scope="person">
          <Chips<"same" | RegionStyle> label={name} value={mine.parts?.[kind] ?? "same"} options={[["same", "as above"], ...REGION]} onPick={(v) => {
            const parts = { ...(mine.parts ?? {}) };
            if (v === "same" || !v) delete parts[kind];
            else parts[kind] = v;
            setMine({ ...mine, parts });
          }} />
        </Setting>
      ))}
      <Setting id="design-symbol-style" label="This cell's style" scope="design" hint="Overrides each person's style when placing in this cell, and is what exports draw. KiCad's own parts (Device:R) switch to the generic cell when their pins match.">
        <span className="settings-control">
          <select value={design?.symbols ?? ""} disabled={!z.project} aria-label="This cell's symbol style" onChange={(e) => switchDesign(e.target.value ? { ...(design ?? {}), symbols: e.target.value as RegionStyle } : {})}>
            <option value="">each person's own</option>
            <option value="ansi">ANSI (US)</option>
            <option value="iec">IEC (Europe, Asia)</option>
          </select>
          <button type="button" className="mini" disabled={!z.project} onClick={() => switchDesign(design ?? { symbols: mine.symbols ?? "ansi", ...(mine.rails ? { rails: mine.rails } : {}), ...(mine.parts ? { parts: mine.parts } : {}) })}
            title="Redraw this cell's parts in this style now, and stand its power symbols upright with their names: one undo step">Switch this cell</button>
        </span>
      </Setting>
    </>
  );
}
