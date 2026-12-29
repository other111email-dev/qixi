/**
 * The hotkey list (?), D0035. Works without AI and offline: every action, its
 * keys, and click-to-rebind; since D0373 every command too, found by its words
 * and run from here. The chat agent can do the same by request.
 * Below the keys: the person's other preferences (selection, page, simulation
 * runs' raw results, D0158).
 */
import { ACTIONS_OF, defaultsPatch, keymapOf, keymapPatch, overridesOf, SIM_KEEP_RAW_DEFAULT } from "@zhinu/core";
import { currentSituation, HotkeyIndex, pressKey, setKeyStripHidden, useKeyStripHidden } from "@qixi/workbench";
import { useState } from "react";
import { useZhinu } from "./context.tsx";
import { threeDKeys } from "./three-d-windows.ts";

/**
 * Zhinü's keys in the shell's index (@qixi/workbench HotkeyIndex, batch 11 item 9, D0256), with her preferences
 * below. Since D0373 it is also find a command: "Type what you want:", click a row or Enter runs it.
 */
export function HotkeyHelp({ query, onAsk, runAction }: { query?: string; onAsk?(text: string): void; runAction?(action: string): void }) {
  const z = useZhinu();
  // The 3D window's keys when it is in front (Niulang's, Qixi Q0089), else the schematic's, or the layout editor's (D0262) when it was in use.
  const [which, setWhich] = useState<"zhinu" | "layout" | "niulang">(threeDKeys.here() ? "niulang" : currentSituation().startsWith("layout") ? "layout" : "zhinu");
  const stripHidden = useKeyStripHidden();
  return (
    <HotkeyIndex
      table={ACTIONS_OF[which]}
      keymap={which === "zhinu" ? z.keymap : keymapOf(z.prefs, which)}
      overrides={overridesOf(z.prefs, which)}
      onRebind={(o) => z.setPrefs(keymapPatch(which, o))}
      onReset={() => z.setPrefs(defaultsPatch(which))}
      onClose={() => z.setHelpOpen(false)}
      resetLabel={which === "zhinu" ? "Reset to KiCad's" : "Reset to the defaults"}
      appName={which === "zhinu" ? "Zhinü" : which === "layout" ? "Layout" : "Niulang"}
      {...(query ? { query } : {})}
      {...(onAsk ? { onAsk } : {})}
      {...(runAction && which === "zhinu" ? { runAction } : which !== "zhinu" ? { runAction: (a: string) => void setTimeout(() => pressKey((keymapOf(z.prefs, which) as Record<string, string[]>)[a]?.[0]), 0) } : {})}
      keyOnly={["help", "talk", "compareBefore", "compareAfter"]}
      commandWindows={which === "zhinu" ? ["schematic"] : which === "layout" ? ["layout"] : ["view"]}
      hint="Click a row to do it; click its key to change it. Or just ask in the chat: “what's the key for wires?”, “make wire Ctrl+W”."
      // The schematic's Ctrl+click toggles (D0457); the layout has no Ctrl toggle: Ctrl+press on a part starts Move alone (D0499).
      foot={which === "zhinu"
        ? "Click to select; Shift+click adds, Ctrl+click toggles; drag a part to move it with the selection (its wires follow), Ctrl+drag moves it alone. Zoom: wheel or pinch. Pan: right- or middle-drag, or one finger."
        : which === "niulang" ? "3D view: drag to orbit, right-drag to pan, scroll to zoom; click a hole or a named face to see its other side."
        : "Click to select; Shift+click adds or takes out; drag a part to move it with the selection, its tracks following; Ctrl+drag moves it alone (tracks stay). Zoom: wheel or pinch. Pan: right- or middle-drag, or one finger."}
    >
        <div className="help-prefs">
          <button type="button" className={`chip${which === "zhinu" ? " on" : ""}`} aria-pressed={which === "zhinu"} onClick={() => setWhich("zhinu")}>Schematic keys</button>
          <button type="button" className={`chip${which === "layout" ? " on" : ""}`} aria-pressed={which === "layout"} onClick={() => setWhich("layout")}>Layout keys</button>
          {z.has("niulang") && <button type="button" className={`chip${which === "niulang" ? " on" : ""}`} aria-pressed={which === "niulang"} onClick={() => setWhich("niulang")}>3D keys</button>}
          <label><input type="checkbox" checked={!stripHidden} onChange={(e) => setKeyStripHidden(!e.target.checked)} /> Show the key strip (words + keys under the schematic and the layout)</label>
        </div>
        <div className="help-prefs">
          <span>Drag on empty space selects with a</span>
          <select value={z.prefs.selectShape ?? "box"} onChange={(e) => z.setPrefs({ selectShape: e.target.value as "lasso" | "box" })} aria-label="Selection shape">
            <option value="lasso">lasso</option>
            <option value="box">box</option>
          </select>
          <span>· Page:</span>
          <select value={z.prefs.page ?? "infinite"} onChange={(e) => z.setPrefs({ page: e.target.value as "infinite" | "bounded" })} aria-label="Page">
            <option value="infinite">infinite</option>
            <option value="bounded">bounded (fits the paper)</option>
          </select>
        </div>
        {/* Disk space for simulations (D0158): out of the Simulate panel, here and through the chat. */}
        <div className="help-prefs" title="Each Run is a folder under views/simulation/runs/ (Qixi Q0016), kept until you delete it. With a number here, older runs lose only out.raw (the big file); deck.cir, log.txt and run.json stay. 0 keeps every out.raw.">
          <span>Simulation: keep raw results (out.raw) of the newest</span>
          <input className="field-input help-num" type="number" min={0} value={z.prefs.simKeepRaw ?? SIM_KEEP_RAW_DEFAULT} aria-label="Runs per simulation that keep their raw results" onChange={(e) => {
            const n = Math.floor(Number(e.target.value));
            if (Number.isFinite(n) && n >= 0) z.setPrefs({ simKeepRaw: n });
          }} />
          <span>runs per sim (0: all)</span>
        </div>
    </HotkeyIndex>
  );
}
