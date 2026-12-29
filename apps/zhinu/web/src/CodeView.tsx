/**
 * Every text file's viewer (D0529, batch 45 item 5): CodeMirror 6, with colours by the file's kind, folding,
 * find and go to a line. An agent's highlight and ink on lines work as before (D0142). Very big files keep the plain
 * viewer. A cell's notes and Verilog can be changed (D0534). This file loads when the first text file opens (App.tsx `lazyPanel`), and CodeMirror with it.
 */
import type { SessionClient } from "@zhinu/core";
import { useEffect, useMemo, useRef, useState } from "react";
import type { EditorView } from "@codemirror/view";
import { BigFileView, type CodeViewProps } from "./code/BigFileView.tsx";
import { keepState, type TextPlace } from "./code/drafts.ts";
import { Editor, type Typing } from "./code/Editor.tsx";
import { EditNotes, SaveState } from "./code/EditParts.tsx";
import { useTextEdit } from "./code/use-text-edit.ts";
import { FindBar } from "./code/FindBar.tsx";
import { tooBig } from "./code/size.ts";

export function CodeView({ edit, ...p }: CodeViewProps & { edit?: FileEdit }) {
  const big = useMemo(() => tooBig(p.text), [p.text]);
  return big ? <BigFileView {...p} /> : edit && p.text.length <= EDIT_MOST ? <EditedFile {...p} edit={edit} /> : <SmallFile {...p} />;
}

/** A file longer than this isn't asked about: the server changes none over 1 MB, and it would be read twice. */
const EDIT_MOST = 1024 * 1024;
export interface FileEdit { client: SessionClient; place: TextPlace; root: "design" | "kb" | "workspace"; path: string; allowed: boolean; /** The window says already why this file is read-only. */ said?: boolean }

/** A file someone may change, or the reason they can't (D0534). */
function EditedFile({ edit, ...p }: CodeViewProps & { edit: FileEdit }) {
  const { client, root, path } = edit;
  const e = useTextEdit(edit.place, () => client.call("files.text", { root, path }), edit.allowed);
  useEffect(() => {
    const offs = [client.on("files", e.read), client.on("kbChanged", e.read)];
    return () => offs.forEach((off) => off());
  }, [client, e.read]);
  const { key } = edit.place;
  return (
    <SmallFile
      {...p}
      text={e.text ?? p.text}
      notes={<>
        {e.file?.readOnly && edit.allowed && !edit.said && <div className="file-note" role="note">Read-only. {e.file.readOnly}.</div>}
        <EditNotes e={e} />
      </>}
      {...(e.file ? { state: <SaveState e={e} /> } : {})}
      {...(e.can ? { typing: { onText: e.type, onSave: () => void e.save(), chosen: e.chosen, state: e.draft?.state, onLeave: (s: unknown) => keepState(key, s) } } : {})}
    />
  );
}

function SmallFile({ text, lang, focusLine, focusKey, highlight, ink, bar, notes, state, typing }: CodeViewProps & { notes?: React.ReactNode; state?: React.ReactNode; typing?: Typing }) {
  const [view, setView] = useState<EditorView>();
  const find = useRef<HTMLInputElement>(null);
  return (
    <div className="code">
      <FindBar view={view} text={text} input={find} state={state}>{bar}</FindBar>
      {notes}
      <Editor
        text={text}
        name={ink?.name ?? ""}
        lang={lang}
        {...(focusLine !== undefined ? { focusLine } : {})}
        {...(focusKey !== undefined ? { focusKey } : {})}
        {...(highlight ? { highlight } : {})}
        {...(ink ? { ink } : {})}
        {...(typing ? { typing } : {})}
        onView={setView}
        onFind={() => (find.current?.focus(), find.current?.select())}
      />
    </div>
  );
}
