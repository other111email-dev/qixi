/**
 * Zhinü's Draw (D0107): the shared ink layer (@qixi/workbench `UniversalInk`, batch 9, D0227) over the
 * open design's ink (ink-store.ts), with Zhinü's extras plugged in: the agents' ink controls (D0128),
 * Whiteboards (D0142), talking while drawing (D0165), and "Show the chat" into Zhinü's chat.
 */
import { agentInkView, type AcrossStore, pageInk, sessionAcrossStore, tabPageInk, UniversalInk as SharedInk, talkInk, withPageInk } from "@qixi/workbench";
import { keymapOf, placeName } from "@zhinu/core";
import { useEffect, useMemo, useSyncExternalStore } from "react";
import { type ChatRef, chipOf } from "../ask-about.tsx";
import { zhinuDrawInk } from "../chat-host.ts";
import { sameCell } from "../cell-renames.ts";
import { useZhinu } from "../context.tsx";
import { noCellInk } from "../cell-loaded.ts";
import { can } from "../role.ts";
import { marksOf, zhinuInkStore } from "./ink-store.ts";
import { withViewInk } from "./view-ink-store.ts";
import { threeDInk } from "../three-d-windows.ts";

const toast = (text: string) => window.dispatchEvent(new CustomEvent("zhinu-toast", { detail: text }));

export function UniversalInk() {
  const z = useZhinu();
  const client = z.src.client;
  const marks = useMemo(() => marksOf(z.project), [z.project?.overlays, z.project?.provenance]);
  // Over a 3D window: kept with the cell it shows (Qixi Q0089).
  const view = useSyncExternalStore(threeDInk.subscribe, threeDInk.get);
  // With no cell to keep it in, or for somebody who may only look, ink is this page's own (Qixi Q0575).
  const who = z.src.me?.id ?? "human", looks = !!client && (client.hello.access?.level === "viewer" || !can(client, "annotate"));
  const onlyHere = !!client && (looks || noCellInk(z.src)), cell = z.src.designId;
  const page = useMemo(() => pageInk(tabPageInk(who)), [who]);
  const store = useMemo(() => withViewInk(withPageInk(zhinuInkStore({ client, project: z.project, netlist: z.netlist, marks }), page, { cell, onlyHere, who }), view, looks ? who : undefined), [client, z.project, z.netlist, marks, view, page, cell, onlyHere, who, looks]);
  // Strokes drawn across windows, each kept once in the knowledge base's chat/ink/ (Qixi Q0030); with no knowledge base, one piece per place.
  const across = useMemo(() => (client ? sessionAcrossStore((m, p) => client.call(m, p as never) as never, (fn) => client.on("kbInk", fn), () => z.src.me?.id) : undefined), [client]);
  useEffect(() => { void across?.load(); }, [across]);
  // Who may only look keeps a stroke over two windows as its pieces, as with no knowledge base; others' still show.
  const strokes = useMemo((): AcrossStore | undefined => (across && looks ? { ...across, available: () => false } : across), [across, looks]);
  const fail = (e: Error) => toast(e.message);
  // The draw tool's own keys while drawing (batch 18 item 11, Zhinü D0384), the same table as Niulang's.
  const drawKeys = useMemo(() => keymapOf(z.prefs, "draw"), [z.prefs.keymaps?.draw]);
  return (
    <SharedInk
      store={store}
      across={strokes}
      item={z.src.designId}
      historyKey={z.src.designId}
      sameItem={sameCell}
      me={z.src.me?.id}
      dark={z.dark}
      keys={z.keymap}
      drawKeys={drawKeys}
      keysOff={z.helpOpen}
      storageKey="zhinu.ink"
      redrawKey={z.project?.sketches}
      chat={zhinuDrawInk}
      toast={toast}
      note={looks ? "You can look here, not change things: what you draw stays on this page, and only you see it." : undefined}
      agentTools={(agentInk) =>
        agentInk.length > 0 && (
          <span className="ink-toggles" role="group" aria-label="Agents' ink">
            <span className="sep" />
            <button className={`chip ink-swatch agent${agentInkView.hidden ? "" : " on"}`} aria-pressed={!agentInkView.hidden} onClick={() => z.setPrefs({ agentInk: { ...z.prefs.agentInk, hidden: !agentInkView.hidden } })} title={agentInkView.hidden ? "Show agents' sketches" : "Hide agents' sketches (they stay saved)"} aria-label="Agents' ink shown">
              <span />
            </button>
            <button className={`chip${agentInkView.rough ? " on" : ""}`} aria-pressed={agentInkView.rough} onClick={() => z.setPrefs({ agentInk: { ...z.prefs.agentInk, rough: !agentInkView.rough } })} title="Draw agents' sketches slightly hand-drawn (off: exact lines)">Rough</button>
            <button className={`chip${agentInkView.live ? " on" : ""}`} aria-pressed={agentInkView.live} onClick={() => z.setPrefs({ agentInk: { ...z.prefs.agentInk, playback: agentInkView.live ? "instant" : "live" } })} title="Draw a new agent sketch stroke by stroke (off: all at once)">Live</button>
            <button className="mini" onClick={() => void client?.call("dispatch", { commands: [{ type: "overlay.clear", args: { agentInk: true } }] as never, why: "cleared all agent ink" }).catch(fail)} title="Remove every agent's ink from this cell, in one go (yours stays)">Clear agents' ink</button>
          </span>
        )
      }
      onStrokes={(items, time, describe) => {
        // Talking while drawing (D0165): each stroke's words, by plain code, kept with its time for the transcript.
        if (!talkInk.active || !time) return;
        for (const it of items) {
          const d = describe(it.space, [it.stroke]);
          const words = d.marks.map((m) => m.text).join("; ") || d.text || `a stroke ${d.where || `on ${placeName(it.space)}`}`;
          const ref: ChatRef = { id: it.stroke.id, kind: "ink", label: words, text: d.text || words, ...(d.anchors[0] ? { anchor: d.anchors[0] } : {}), ...(z.src.me?.id ? { by: z.src.me.id } : {}) };
          talkInk.add(time.start, time.end, chipOf(ref).slice(1, -1), ref);
        }
      }}
    />
  );
}

