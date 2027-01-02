/**
 * Zhinü's Settings window (batch 12 item 13, D0295–D0297): the shared Settings (@qixi/workbench) with Zhinü's
 * own parts: the Parts policy (D0243), her two key tables (schematic, layout), and her display choices. It
 * replaces the Features window (D0127's page); the old window id "features" still opens it, at Add-ons.
 */
import { ACTIONS_OF, type Actor, defaultsPatch, keymapOf, keymapPatch, overridesOf, SIM_KEEP_RAW_DEFAULT } from "@zhinu/core";
import { currentSituation, HotkeyTable, PlotSection, ScopeBadge, Setting, SettingsWindow, sharedSections, type SharedSectionsOptions, useJoinAsks, useOpenReports, useSharedAsks } from "@qixi/workbench";
import { Suspense, useState } from "react";
import { lazyChunk } from "@qixi/workbench";
import { useZhinu } from "./context.tsx";
import { type PinEnds, pinEnds } from "./pin-marks.ts";
import { PartsPolicySection } from "./PartsPolicyPanel.tsx";
import { can } from "./role.ts";
import { SymbolStyleSettings } from "./SymbolStyleSettings.tsx";
import { PythonSettings } from "./PythonSettings.tsx";

/** The session map is the "session" add-on's code (D0127, D0152): it loads when its Settings section opens, not at startup. */
const SessionMapPanel = lazyChunk(() => import("./SessionMapPanel.tsx"), "SessionMapPanel");

const toast = (text: string) => window.dispatchEvent(new CustomEvent("zhinu-toast", { detail: text }));

/** The schematic's keys or the layout editor's (D0262), click to rebind (the Shift+? index stays too). */
function ZhinuKeys() {
  const z = useZhinu();
  const [which, setWhich] = useState<"zhinu" | "layout">(currentSituation().startsWith("layout") ? "layout" : "zhinu");
  const [note, setNote] = useState("");
  return (
    <div className="settings-keys">
      <div className="settings-control">
        <button type="button" className={`chip${which === "zhinu" ? " on" : ""}`} aria-pressed={which === "zhinu"} onClick={() => setWhich("zhinu")}>Schematic keys</button>
        <button type="button" className={`chip${which === "layout" ? " on" : ""}`} aria-pressed={which === "layout"} onClick={() => setWhich("layout")}>Layout keys</button>
        <button type="button" className="mini" onClick={() => z.setPrefs(defaultsPatch(which))}>{which === "zhinu" ? "Reset to KiCad's" : "Reset to the defaults"}</button>
      </div>
      <HotkeyTable table={ACTIONS_OF[which]} keymap={which === "zhinu" ? z.keymap : keymapOf(z.prefs, which)} overrides={overridesOf(z.prefs, which)} onRebind={(o) => z.setPrefs(keymapPatch(which, o))} onNote={setNote} />
      {note && <p className="muted" role="status">{note}</p>}
    </div>
  );
}

/** Zhinü's own display choices, under Display. */
function ZhinuDisplay() {
  const z = useZhinu();
  return (
    <>
      <Setting id="select-shape" label="Drag on empty space selects with a" scope="person">
        <select value={z.prefs.selectShape ?? "box"} onChange={(e) => z.setPrefs({ selectShape: e.target.value as "lasso" | "box" })} aria-label="Selection shape">
          <option value="lasso">lasso</option>
          <option value="box">box</option>
        </select>
      </Setting>
      <SymbolStyleSettings />
      {/* Batch 26 d15 (D0471): off by default; each view on its own. */}
      <Setting id="grid-background" label="Grid background" scope="person" hint="Off by default. Turn on per view; the layout still shows its mm grid while you draw a board outline.">
        <span className="chip-row" role="group" aria-label="Grid background">
          {(["schematic", "layout"] as const).map((k) => {
            const on = !!z.prefs.gridBackground?.[k];
            return <button key={k} type="button" className={`chip${on ? " on" : ""}`} aria-pressed={on} onClick={() => z.setPrefs({ gridBackground: { ...z.prefs.gridBackground, [k]: !on } })}>{k === "schematic" ? "Schematic" : "2D layout"}</button>;
          })}
        </span>
      </Setting>
      <Setting id="page" label="Page" scope="person" hint="Infinite: draw anywhere, the paper size only matters when printing (D0037).">
        <select value={z.prefs.page ?? "infinite"} onChange={(e) => z.setPrefs({ page: e.target.value as "infinite" | "bounded" })} aria-label="Page">
          <option value="infinite">infinite</option>
          <option value="bounded">bounded (fits the paper)</option>
        </select>
      </Setting>
      <Setting id="pin-marks" label="Pin ends show squares" scope="person" hint="A pin's end is its click target, as is its line. Unconnected ends always show KiCad's small circle; connected ends show a square as chosen here (D0390). Pin types are on the pin card.">
        <select value={pinEnds(z.prefs.pinMarks)} onChange={(e) => z.setPrefs({ pinMarks: e.target.value as PinEnds })} aria-label="Pin ends show squares">
          <option value="off">off (selected pins only)</option>
          <option value="hover">on the part under the pointer and selected ones</option>
          <option value="always">always, on every part</option>
        </select>
      </Setting>
      <Setting id="markdown" label="Markdown files open as" scope="person">
        <select value={z.prefs.markdownView ?? "preview"} onChange={(e) => z.setPrefs({ markdownView: e.target.value as "preview" | "source" })} aria-label="Markdown files open as">
          <option value="preview">rendered</option>
          <option value="source">text</option>
        </select>
      </Setting>
      <Setting id="sim-raw" label="Simulation runs that keep their raw results" scope="person" hint="Older runs lose only out.raw (the big file); deck.cir, log.txt and run.json stay (D0158). 0: all.">
        <input className="field-input help-num" type="number" min={0} value={z.prefs.simKeepRaw ?? SIM_KEEP_RAW_DEFAULT} aria-label="Runs per simulation that keep their raw results" onChange={(e) => {
          const n = Math.floor(Number(e.target.value));
          if (Number.isFinite(n) && n >= 0) z.setPrefs({ simKeepRaw: n });
        }} />
      </Setting>
    </>
  );
}

export function SettingsPanel() {
  const z = useZhinu();
  const { src } = z;
  const sharedAsks = useSharedAsks(src.client), joinAsks = useJoinAsks(src.client), reports = useOpenReports(src.client);
  if (!src.client) return <div className="panel-empty">Settings need the session server; offline, Zhinü is the core only and keeps your keys in this browser (Shift+?).</div>;
  const client = src.client;
  const me: Actor = src.me ?? { kind: "human", id: "you" };
  const o: SharedSectionsOptions = {
    app: "zhinu",
    client,
    me,
    features: z.features,
    sharedAsks,
    joinAsks,
    reports,
    admin: can(client, "admin"),
    prefs: z.prefs,
    setPrefs: z.setPrefs,
    toast,
    theme: { choice: z.themeChoice, set: z.setThemeChoice },
    hotkeys: <ZhinuKeys />,
    display: <ZhinuDisplay />,
    sessionMap: <Suspense fallback={<p className="muted">Loading…</p>}><SessionMapPanel /></Suspense>,
  };
  const sections = sharedSections(o, [{
    // The Plot window's mouse (D0501: moved here from the window's bar).
    after: "display",
    section: { id: "plot", title: "Plot", words: ["mouse", "wheel", "scroll", "drag", "zoom", "pan", "box zoom", "waveform", "graph", "plot window"], render: () => <PlotSection o={o} /> },
  }, {
    after: "chat",
    section: {
      id: "parts-policy",
      title: "Parts policy",
      words: ["symbol", "footprint", "model", "datasheet", "kicad", "order", "cross-check", "library", "parts"],
      render: () => (
        <>
          <p className="muted">Applies to: <ScopeBadge scope="kb" /> (<code>_kb/parts-policy.json</code>; engineers change it).</p>
          <PartsPolicySection client={client} />
        </>
      ),
    },
  }, {
    // Computed traces' Python (D0503): which Python, how it's contained, Pyodide.
    after: "parts-policy",
    section: {
      id: "python",
      title: "Python",
      words: ["python", "computed", "traces", "calculator", "numpy", "scipy", "pyodide", "sandbox", "install", "plot", "maths", "math"],
      render: () => <PythonSettings toast={toast} />,
    },
  }]);
  return <SettingsWindow label="Zhinü settings" sections={sections} />;
}
