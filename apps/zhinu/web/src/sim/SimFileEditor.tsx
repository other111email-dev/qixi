/**
 * A simulation file (sims/<name>.cir) in the file viewer, editable (D0140).
 * Save goes through `sim.file.write` like the Simulate form, so it is one
 * undoable edit with provenance, and the agent-text approval rule holds (a
 * person's edit that keeps an agent's risky lines still needs approving in
 * Simulate). Ctrl+S saves. If someone else changes the file while it has
 * unsaved edits here, it says so instead of overwriting either.
 */
import { type CommandCall, type SimFile, simFileRisks, simTextHash } from "@zhinu/core";
import { useStayWhile } from "@qixi/workbench/reconnect";
import { useEffect, useRef, useState } from "react";
import { useZhinu } from "../context.tsx";

const LINE_H = 18;
const toast = (text: string) => window.dispatchEvent(new CustomEvent("zhinu-toast", { detail: text }));

export function SimFileEditor({ sim, line, lineKey }: { sim: SimFile; line?: number; lineKey?: number }) {
  const z = useZhinu();
  const [text, setText] = useState(sim.text);
  /** The file's text when this editor last matched it: edits are relative to it. */
  const [base, setBase] = useState(sim.text);
  const [busy, setBusy] = useState(false);
  const area = useRef<HTMLTextAreaElement>(null);
  const dirty = text !== base;
  const theirs = sim.text !== base;
  useStayWhile(dirty);
  // Someone else (the form, an agent, another tab) changed it: follow along when nothing is unsaved here.
  useEffect(() => {
    if (!dirty) {
      setText(sim.text);
      setBase(sim.text);
    }
  }, [sim.text]);
  useEffect(() => {
    const el = area.current;
    if (!el || line === undefined) return;
    const lines = text.split("\n");
    const start = lines.slice(0, line).reduce((n, l) => n + l.length + 1, 0);
    el.focus();
    el.setSelectionRange(start, start + (lines[line]?.length ?? 0));
    el.scrollTop = Math.max(0, line * LINE_H - el.clientHeight / 3);
  }, [line, lineKey]);

  const save = async () => {
    const c = z.src.client;
    if (!c || !dirty || busy) return;
    setBusy(true);
    try {
      await c.call("dispatch", { commands: { type: "sim.file.write", args: { name: sim.name, text } } as CommandCall as never, why: "Edited in the file viewer" });
      setBase(text.replace(/\r/g, ""));
      toast(`sims/${sim.name}.cir saved (Ctrl+Z undoes it).`);
    } catch (e) {
      toast((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  const risky = sim.author === "agent" && sim.approved?.hash !== simTextHash(sim.text) && simFileRisks(sim.text).length > 0;
  const lines = text.split("\n").length;
  return (
    <div className="file-edit" aria-label={`Editing sims/${sim.name}.cir`}>
      <div className="file-edit-bar">
        <b>sims/{sim.name}.cir</b>
        <span className="muted">simulation file: runs as written; includes circuit.cir</span>
        <button className="primary" disabled={!dirty || busy} onClick={() => void save()} title="Save (Ctrl+S): one undoable edit">{busy ? "Saving…" : "Save"}</button>
        <button className="mini" disabled={!dirty || busy} onClick={() => setText(base)}>Undo my changes</button>
        <span className="code-meta">{dirty ? "unsaved changes" : `${lines.toLocaleString()} lines · saved`}</span>
      </div>
      {dirty && theirs && (
        <div className="file-note" role="alert">
          Changed elsewhere since you started editing (the Simulate form, an agent or another window).{" "}
          <button className="mini" onClick={() => (setText(sim.text), setBase(sim.text))}>Take theirs</button>{" "}
          <button className="mini" onClick={() => setBase(sim.text)}>Keep mine</button>
        </div>
      )}
      {risky && <div className="file-note" role="note">An agent wrote, or another Qixi sent, lines here that reach outside the simulation: they run only after you approve them in Simulate.</div>}
      <textarea
        ref={area}
        value={text}
        spellCheck={false}
        aria-label={`Text of sims/${sim.name}.cir`}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => {
          if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "s") {
            e.preventDefault();
            void save();
          }
          // Keys typed here are text, not the schematic's hotkeys.
          e.stopPropagation();
        }}
      />
    </div>
  );
}
