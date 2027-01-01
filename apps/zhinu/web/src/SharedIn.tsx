/**
 * "Where to put it?" (Q0260): a file came from another app. Into the chat message, where it waits until the person sends it, or
 * into the open cell or the library by the commands there are, as far as the person may. Nothing goes anywhere before a tap.
 */
import { freeWhiteboardName, SHARE_ACCEPT, type SessionClient } from "@zhinu/core";
import { plainError, showChat, useBeforeWelcome, useKbHere } from "@qixi/workbench";
import { useEffect, useRef, useState } from "react";
import { chatStore } from "./chat-host.ts";
import { dropShared, type Kind, kindOf, kindOfAll, lookShared, type SharedIn as Shared } from "./shared-in.ts";
import { forgetShare, shareWord } from "./share-word.ts";
import { pictureOf } from "./sketch/picture-of.ts";
import { useZhinu } from "./context.tsx";

type Where = "chat" | "board" | "sheet" | "open";
/** The chat takes so many at a time (chat-store.ts addImages). */
const IN_CHAT = 8;

export function SharedIn({ client, person, edits, owner, open }: { client: SessionClient; person: string | undefined; edits: boolean; owner: boolean; /** As a file dropped on the page. */ open(files: File[]): void }) {
  const z = useZhinu(), kb = useKbHere(), [shared, setShared] = useState<Shared>(), [busy, setBusy] = useState(false), [error, setError] = useState<string>();
  const input = useRef<HTMLInputElement>(null), wants = useRef<Where>("chat"), first = useRef<HTMLButtonElement & HTMLHeadingElement>(null);
  useEffect(() => {
    let live = true;
    lookShared(shareWord(person), person).then((s) => live && setShared(s), () => undefined);
    return () => { live = false; };
  }, [person]);
  // On the question, not on a button: a key pressed at the wrong moment puts nothing anywhere.
  useEffect(() => first.current?.focus(), [shared]);
  useBeforeWelcome(!!shared);
  if (!shared) return null;
  const close = () => {
    void ("caches" in window ? dropShared() : Promise.resolve()).catch(() => undefined);
    forgetShare();
    setShared(undefined);
  };
  if (shared.from === "nowhere") return (
    <div className="help-back">
      <div className="help" role="alertdialog" aria-label="Shared to Qixi">
        <h3>Shared to Qixi</h3>
        <p>{shared.why}</p>
        <div className="modal-actions"><button ref={first} className="primary" onClick={close}>Close</button></div>
      </div>
    </div>
  );

  const put = async (where: Where, files: File[]) => {
    const kinds = new Set(files.map(kindOf));
    if (where === "chat") {
      if (kinds.has("file")) throw new Error("The message takes pictures and PDFs");
      showChat();
      const was = new Set(chatStore.pending);
      await chatStore.addImages(files, "file");
      if (!chatStore.pending.some((a) => !was.has(a))) throw new Error("It couldn't be read, so nothing was added to the message. It is still here: choose another place, or leave it");
    } else if (where === "board") {
      if (kinds.size !== 1 || !kinds.has("image")) throw new Error("A whiteboard takes pictures");
      const shapes = [];
      let y = 0;
      for (const f of files) {
        const p = await pictureOf(f), w = Math.min(80, p.w / 4), h = (w * p.h) / p.w;
        shapes.push({ id: `sh-${crypto.randomUUID().slice(0, 8)}`, kind: "image" as const, box: { x: 0, y, w, h }, src: p.src, ...(f.name ? { alt: f.name } : {}) });
        y += h + 5;
      }
      const id = `wb-${crypto.randomUUID().slice(0, 8)}`, name = freeWhiteboardName(z.project?.sketches, "Shared");
      await client.call("dispatch", { commands: [{ type: "sketch.create", args: { id, name } }, { type: "sketch.shapes.put", args: { sketch: id, shapes } }] as never, why: `${files.length === 1 ? "a picture" : `${files.length} pictures`} shared from another app` });
      window.dispatchEvent(new CustomEvent("zhinu-scratch", { detail: id }));
    } else if (where === "sheet") {
      const b = new Uint8Array(await files[0]!.arrayBuffer());
      let bin = "";
      for (let i = 0; i < b.length; i += 32768) bin += String.fromCharCode(...b.subarray(i, i + 32768));
      const r = await client.call("datasheet.read", { base64: btoa(bin), name: files[0]!.name });
      window.dispatchEvent(new CustomEvent("zhinu-toast", { detail: `The datasheet of ${r.datasheet.part.mpn} is in the library` }));
    } else open(files);
  };
  const go = async (where: Where, files: File[]) => {
    setBusy(true);
    setError(undefined);
    try {
      await put(where, files);
      close();
    } catch (e) {
      // From the app they come once: they are here now, so another place can still be chosen.
      setShared({ ...(shared.from === "web" ? shared : { from: "web" as const }), files });
      setError(plainError(e));
    }
    setBusy(false);
  };
  const choose = (where: Where) => {
    if (shared.from === "web") return void go(where, shared.files);
    wants.current = where;
    input.current!.click();
  };

  const n = shared.from === "web" ? shared.files.length : shared.n, kind: Kind = shared.from === "web" ? kindOfAll(shared.files) : shared.kind;
  const chat = shared.from === "web" ? shared.files.every((f) => kindOf(f) !== "file") : kind !== "file" || n > 1;
  const cell = z.project && z.src.mode === "live" ? z.project.name : undefined;
  const what = shared.from === "web" && n === 1 ? shared.files[0]!.name : `${n === 1 ? "one" : n} ${{ image: "picture", pdf: "PDF", file: "file" }[kind]}${n === 1 ? "" : "s"}`;
  return (
    <div className="help-back">
      <div className="help" role="dialog" aria-modal="true" aria-label="Shared to Qixi" data-testid="shared-in">
        <h3 ref={first} tabIndex={-1}>Where to put it?</h3>
        <p><b>{what}</b>, shared from another app{shared.from === "web" && shared.before ? ", before anybody signed in here" : ""}.{n > IN_CHAT && chat && ` The message takes the first ${IN_CHAT}.`}</p>
        {shared.from === "web" && shared.text && <p className="muted">With it came: <span style={{ overflowWrap: "anywhere" }}>{shared.text}</span></p>}
        {kb && <p>Into the knowledge base <b>{kb.name}</b>, which is open here. For another one, leave it, open that one, and share it again.</p>}
        <div className="chat-actions">
          {chat && <button className="mini primary" disabled={busy} onClick={() => choose("chat")}>In the chat message</button>}
          {kind === "image" && edits && cell && <button className="mini" disabled={busy} onClick={() => choose("board")}>On a new whiteboard of {cell}</button>}
          {kind === "pdf" && n === 1 && owner && <button className="mini" disabled={busy} onClick={() => choose("sheet")}>In the library, as a datasheet</button>}
          {kind !== "image" && <button className="mini" disabled={busy} onClick={() => choose("open")}>{kind === "pdf" ? "Only open it" : "Open or import it"}</button>}
          <button className="mini" disabled={busy} onClick={close}>Leave it</button>
        </div>
        <p className="muted">If you didn't share this, leave it.</p>
        {chat && <p className="muted">In the message it waits until you send it; no AI sees it before.</p>}
        {kind === "image" && !edits && <p className="muted">You may look here but not change cells, so it can only go into your message.</p>}
        {kind === "image" && edits && !cell && <p className="muted">With a cell open, a picture can also go on a whiteboard of it.</p>}
        {busy && <p role="status">One moment…</p>}
        {error && <p className="error" role="alert">{error}</p>}
        {shared.from === "app" && <input ref={input} type="file" accept={SHARE_ACCEPT} multiple hidden aria-label="What you shared"
          onChange={(e) => { const files = [...(e.target.files ?? [])]; e.target.value = ""; if (files.length) (forgetShare(), void go(wants.current, files)); }} />}
      </div>
    </div>
  );
}
