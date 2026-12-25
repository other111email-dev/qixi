/**
 * One text file on screen that may be changed (D0534): the file as it is now, the person's draft over it, saving, and
 * what to do when someone else changed the file meanwhile. The Code window's sources and the file viewer share it.
 */
import type { TextFile } from "@zhinu/core";
import { useCallback, useEffect, useRef, useState } from "react";
import { type Draft, draftOf, drop, keepMine, nextOrder, save, savedAs, type as typed, type TextPlace, useDraft } from "./drafts.ts";

export interface TextEdit {
  place: TextPlace;
  /** As it is on disk; undefined until it is read. */
  file: TextFile | undefined;
  error: string | undefined;
  draft: Draft | undefined;
  /** What the window shows: the draft, else the file. */
  text: string | undefined;
  /** May be typed in. */
  can: boolean;
  /** The file isn't the one the draft was typed in any more. */
  changed: boolean;
  /** Why the last save didn't happen. */
  failed: string | undefined;
  busy: boolean;
  type(text: string): void;
  /** True when nothing is left unsaved. */
  save(): Promise<boolean>;
  mine(): void;
  /** Their text instead; undo brings the person's back. */
  theirs(): void;
  /** For the editor: the text that comes in now was taken that way (true once). */
  chosen(): boolean;
  read(): void;
}

export function useTextEdit(place: TextPlace, readFile: () => Promise<TextFile>, allowed: boolean): TextEdit {
  const { key } = place;
  const [got, setGot] = useState<{ key: string; n: number; file?: TextFile; error?: string }>();
  const [failed, setFailed] = useState<{ key: string; why: string }>();
  const [busy, setBusy] = useState(false);
  const took = useRef(false);
  const now = useRef({ key, n: 0, readFile, place });
  Object.assign(now.current, { key, readFile, place });
  const read = useCallback(() => {
    const n = (now.current.n = nextOrder()), k = now.current.key, newest = () => now.current.n === n && now.current.key === k;
    now.current.readFile().then((file) => newest() && setGot({ key: k, n, file }), (e: Error) => newest() && setGot((g) => ({ key: k, n, ...(g?.key === k && g.file ? { file: g.file } : {}), error: e.message })));
  }, []);
  useEffect(read, [read, key]);

  const draft = useDraft(key), wrote = savedAs(key), mineNow = got?.key === key ? got : undefined;
  const file = mineNow && wrote && wrote.n > mineNow.n ? wrote.file : mineNow?.file;
  const changed = !!draft && !!file && draft.hash !== file.hash;
  // They wrote the very same, or the person went back to what is there.
  useEffect(() => { if (draft && file && draft.text === file.text && !busy) drop(key); }, [draft, file, key, busy]);
  const can = allowed && !!file && !file.readOnly;
  return {
    place, file, error: mineNow?.error, draft, text: draft?.text ?? file?.text, can, changed, busy,
    failed: failed?.key === key ? failed.why : undefined,
    type: (text) => { if (file) (typed(place, text, file), setFailed(undefined)); },
    save: async () => {
      if (!draftOf(key)) return true;
      if (changed) return false;
      setBusy(true);
      setFailed(undefined);
      try {
        await save(key);
        return !draftOf(key);
      } catch (e) {
        // The page says that it is trying again, and brings the text back (reconnect.ts); there is nothing to read now.
        if (/^Connection closed/.test((e as Error).message)) return setFailed({ key, why: "Qixi can't be reached now. What you typed stays, and is still here when Qixi is back." }), false;
        setFailed({ key, why: (e as Error).message });
        read();
        return false;
      } finally {
        setBusy(false);
      }
    },
    mine: () => { if (file) (keepMine(key, file), setFailed(undefined)); },
    theirs: () => ((took.current = true), drop(key), setFailed(undefined)),
    chosen: () => {
      const was = took.current;
      took.current = false;
      return was;
    },
    read,
  };
}
