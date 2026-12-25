/**
 * Notes on the sheet (Qixi Q0026, batch 33 m3; written in place, Q0028, batch 34 c1): knowledge nodes with a place on a
 * page, drawn on the **Sheet notes** layer in the sheet's own text look. The schematic window's small block: the Sheet
 * notes chip (layer on / off, remembered per browser), the note under the pointer, the in-place editor (double-click,
 * like Draw's Text), the note being dragged, and the right-click actions (Back to ink, Remove). No form and no "who it
 * is for": that is picked per export (Export…), and the `audience` field stays in the data for agents and imports.
 * Every change is a command on the node (`note.edit`, `note.place`, `note.toInk`, `note.remove`), so the agent's tools
 * and this window do the same thing (D0004). A person's edit, move, Back to ink and Remove are on Undo (Ctrl+Z), and
 * nothing deletes a note: Remove and Back to ink retire its node, kept in the knowledge and restorable (Qixi Q0032).
 */
import { Refused, useAnswer } from "@qixi/workbench";
import { noteStyle, type Project, type ShownNote, shownNotes } from "@zhinu/core";
import { textWidth } from "@zhinu/render";
import { useEffect, useState } from "react";

const toast = (detail: string) => window.dispatchEvent(new CustomEvent("zhinu-toast", { detail }));
const KEY = "zhinu.notesLayer";

/** The Notes layer: on unless turned off in this browser. */
export function useNotesLayer(): [boolean, (on: boolean) => void] {
  const read = () => {
    try {
      return localStorage.getItem(KEY) !== "off";
    } catch {
      return true;
    }
  };
  const [on, setOn] = useState(read);
  useEffect(() => {
    const f = () => setOn(read());
    window.addEventListener("zhinu-notes-layer", f);
    return () => window.removeEventListener("zhinu-notes-layer", f);
  }, []);
  return [
    on,
    (v: boolean) => {
      try {
        localStorage.setItem(KEY, v ? "on" : "off");
      } catch {
        /* the layer still changes in this window */
      }
      setOn(v);
      window.dispatchEvent(new Event("zhinu-notes-layer"));
    },
  ];
}

/** The chip in the window bar: "Sheet notes 2", lit when shown. The AI's callout cards aren't notes: it doesn't hide those. */
export function NotesLayerChip({ on, set, count }: { on: boolean; set(on: boolean): void; count: number }) {
  return (
    <button type="button" className={`chip${on ? " on" : ""}`} aria-pressed={on} onClick={() => set(!on)} data-notes-layer
      title={`Sheet notes: the design's own text on the sheet (${count} on this cell). ${on ? "Click to hide them" : "Click to show them"}; the agent's cards and your ink stay. Exports carry only the notes ticked for them (Export…).`}>Sheet notes {count}</button>
  );
}

/** A note's box on the page (mm): its top-left corner and size, from its place and look. */
export function noteBox(n: ShownNote): { x0: number; y0: number; w: number; h: number } {
  const s = noteStyle(n.place);
  const lines = n.text.split("\n");
  const w = n.place.box ? n.place.box.x : Math.max(...lines.map((l) => textWidth(l, s.size)));
  const h = n.place.box ? n.place.box.y : s.size * 1.6 * lines.length;
  let x0 = n.place.at.x, y0 = n.place.at.y;
  if (!n.place.box) {
    if (s.h === "center") x0 -= w / 2;
    else if (s.h === "right") x0 -= w;
    if (s.v === "bottom") y0 -= h;
    else if (s.v === "center") y0 -= h / 2;
  }
  return { x0, y0, w, h };
}

/** The note whose text is under a point of the page (mm), if any. */
export function noteAt(project: Project, page: string, at: { x: number; y: number }, slack = 0.6): ShownNote | undefined {
  for (const n of shownNotes(project, { page })) {
    const b = noteBox(n);
    if (at.x >= b.x0 - slack && at.x <= b.x0 + b.w + slack && at.y >= b.y0 - slack && at.y <= b.y0 + b.h + slack) return n;
  }
  return undefined;
}

type Client = { call(method: "dispatch", params: { commands: never }): Promise<unknown> } | undefined;
/** Rejects when it isn't done; `send` says why in passing instead. */
const ask = (client: Client, type: string, args: Record<string, unknown>) =>
  client?.call("dispatch", { commands: { type, args } as never }) ?? Promise.reject(new Error("Notes need the session server."));
const send = (client: Client, type: string, args: Record<string, unknown>) =>
  ask(client, type, args).catch((e: Error) => void toast(e.message));

/** Page mm → this window's pixels (the viewer's view), relative to the window's drawing area. */
export type ToScreen = (p: { x: number; y: number }) => { x: number; y: number };

/**
 * Edit a note in place (Q0028): the same kind of box as Draw's Text, over the note's words in the sheet-note look.
 * Enter or clicking away saves, Shift+Enter is a new line, Esc cancels. Emptied: nothing changes (Remove is on the
 * right-click), so a slip never deletes design text.
 */
export function NoteEditor({ note, toScreen, pxPerMm, client, onClose }: { note: ShownNote; toScreen: ToScreen; pxPerMm: number; client: Client; onClose(): void }) {
  const [text, setText] = useState(note.text);
  const b = noteBox(note);
  const at = toScreen({ x: b.x0, y: b.y0 });
  const px = Math.max(11, noteStyle(note.place).size * pxPerMm);
  const lines = text.split("\n");
  // It stays open with its words until they are kept, also when the person clicks elsewhere to copy or reload.
  const answer = useAnswer(text);
  const save = async () => {
    const t = text.replace(/\s+$/, "");
    if (!t.trim()) return (answer.clear(), onClose(), toast("A sheet note can't be empty: it keeps its words. Right-click → Remove takes it away."));
    if (t === note.text) return (answer.clear(), onClose());
    if (await answer.send(() => ask(client, "note.edit", { id: note.id, text: t }))) onClose();
  };
  return (<>
    <Refused why={answer.why} at={{ x: at.x - 4, y: at.y - 3 }} under={lines.length * px * 1.6 + 10} />
    <textarea
      readOnly={answer.waiting}
      className="note-edit"
      data-note-edit={note.id}
      aria-label="Edit sheet note"
      autoFocus
      value={text}
      rows={lines.length}
      cols={Math.max(12, ...lines.map((l) => l.length + 2))}
      style={{ left: at.x - 4, top: at.y - 3, fontSize: px }}
      title="Enter saves · Shift+Enter: new line · Esc cancels · drag the note to move it"
      onChange={(e) => setText(e.target.value)}
      onKeyDown={(e) => {
        e.stopPropagation();
        if (e.key === "Escape") (answer.clear(), onClose());
        else if (e.key === "Enter" && !e.shiftKey) (e.preventDefault(), void save());
      }}
      onBlur={() => void save()}
      onPointerDown={(e) => e.stopPropagation()}
      onFocus={(e) => e.currentTarget.select()}
    />
  </>);
}

/** A note being dragged (Q0028): its words where it will land, in the sheet-note look. */
export function NoteGhost({ note, dx, dy, toScreen, pxPerMm }: { note: ShownNote; dx: number; dy: number; toScreen: ToScreen; pxPerMm: number }) {
  const b = noteBox(note);
  const at = toScreen({ x: b.x0 + dx, y: b.y0 + dy });
  return (
    <div className="note-ghost" role="status" aria-label="Moving sheet note" style={{ left: at.x, top: at.y, fontSize: Math.max(11, noteStyle(note.place).size * pxPerMm) }}>
      {note.text}
    </div>
  );
}

/** The 1.27 mm grid notes snap to. */
const snap = (v: number) => Number((Math.round(v / 1.27) * 1.27).toFixed(4));

/** Move a note by (dx, dy) mm (a drag), its place snapped to the 1.27 mm grid. */
export function moveNote(client: Client, note: ShownNote, dx: number, dy: number) {
  return send(client, "note.place", { id: note.id, place: { page: note.place.page, at: { x: snap(note.place.at.x + dx), y: snap(note.place.at.y + dy) } } });
}

/** Make it a sheet note (b12, Q0028): Draw ink's words on the sheet become a note shown where they were written. */
export function makeInkKnowledge(client: Client, overlay: { uuid: string; ink?: { strokes: { shape?: string; text?: string }[] } }) {
  const words = (overlay.ink?.strokes ?? []).filter((s) => s.shape === "text" && s.text).map((s) => s.text!).join("\n");
  const text = words ? undefined : window.prompt("What does it say? (the note keeps these words)")?.trim();
  if (!words && !text) return;
  void send(client, "note.fromInk", { overlay: overlay.uuid, ...(text ? { text, strokes: (overlay.ink?.strokes ?? []).map((s) => (s as { id?: string }).id).filter(Boolean) } : {}) }).then(() => toast("It's a sheet note now: part of the design, ticked for KiCad, not for the PDF or the fab package (Export…)."));
}

/** Back to ink (Q0028): a sheet note becomes Draw text again, yours, same words and place; the note is retired (Q0032). */
export function noteToInk(client: Client, note: ShownNote) {
  void send(client, "note.toInk", { id: note.id, color: inkColour() }).then(() => toast("It's ink again: yours, kept with the chat, never exported. Ctrl+Z makes it a note again."));
}

/** Remove a sheet note: retired (Q0032), off the sheet and every export, kept in the knowledge; Ctrl+Z brings it back. */
export function removeNote(client: Client, note: ShownNote) {
  void send(client, "note.remove", { id: note.id }).then(() => toast("Removed from the sheet and the exports. It stays in the knowledge, retired: Ctrl+Z brings it back."));
}

/** The person's Draw colour (UniversalInk's prefs under its default key "qixi.ink"; red unless they picked another). */
function inkColour(): string {
  try {
    const v = JSON.parse(localStorage.getItem("qixi.ink") ?? "{}") as { color?: unknown };
    return typeof v.color === "string" ? v.color : "red";
  } catch {
    return "red";
  }
}
