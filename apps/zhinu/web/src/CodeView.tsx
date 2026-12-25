/**
 * Every text file's viewer (D0529, batch 45 item 5): CodeMirror 6, read-only, with colours by the file's kind, folding,
 * find and go to a line. An agent's highlight and ink on lines work as before (D0142). Very big files keep the plain
 * viewer. This file loads when the first text file opens (App.tsx `lazyPanel`), and CodeMirror with it.
 */
import { useMemo, useRef, useState } from "react";
import type { EditorView } from "@codemirror/view";
import { BigFileView, type CodeViewProps } from "./code/BigFileView.tsx";
import { Editor } from "./code/Editor.tsx";
import { FindBar } from "./code/FindBar.tsx";
import { tooBig } from "./code/size.ts";

export function CodeView(p: CodeViewProps) {
  const big = useMemo(() => tooBig(p.text), [p.text]);
  return big ? <BigFileView {...p} /> : <SmallFile {...p} />;
}

function SmallFile({ text, lang, focusLine, focusKey, highlight, ink, bar }: CodeViewProps) {
  const [view, setView] = useState<EditorView>();
  const find = useRef<HTMLInputElement>(null);
  return (
    <div className="code">
      <FindBar view={view} text={text} input={find}>{bar}</FindBar>
      <Editor
        text={text}
        name={ink?.name ?? ""}
        lang={lang}
        {...(focusLine !== undefined ? { focusLine } : {})}
        {...(focusKey !== undefined ? { focusKey } : {})}
        {...(highlight ? { highlight } : {})}
        {...(ink ? { ink } : {})}
        onView={setView}
        onFind={() => (find.current?.focus(), find.current?.select())}
      />
    </div>
  );
}
