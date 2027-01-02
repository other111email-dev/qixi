/**
 * Push-to-talk (Zhinü D0036, D0145, D0165): record in the browser, transcribe on the session server (local
 * Whisper, or a cloud provider the person chose). Shared by Zhinü's and Niulang's chats (batch 10, D0234);
 * what the words then do is the app's (Zhinü: a short spoken command or a message; Niulang: a message).
 */
import type { SpokenWord } from "@zhinu/core";
import { useCallback, useEffect, useRef, useState } from "react";
import { pageBusy } from "../reconnect.ts";
import { talkInk } from "./talk-ink.ts";
import { talkPoints } from "./talk-points.ts";

/** What the recorder needs of a session client: `voice.transcribe` (Zhinü's session, which Niulang's app uses too). */
export interface VoiceClient {
  call(method: "voice.transcribe", params: { audio: string; mime: string; words?: boolean }): Promise<{ text: string; words?: SpokenWord[] }>;
}

export type VoiceState = "idle" | "listening" | "transcribing";

function toBase64(buf: ArrayBuffer): string {
  let s = "";
  const bytes = new Uint8Array(buf);
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}

/** Push-to-talk recorder. `stop()` resolves with the transcript (empty if nothing was said); `stop(true)` asks for word times too (D0165). */
export function useVoice(client: VoiceClient | undefined) {
  const [state, setState] = useState<VoiceState>("idle");
  const rec = useRef<{ recorder: MediaRecorder; chunks: Blob[]; stream: MediaStream } | undefined>(undefined);

  // What is said is nowhere else until its words are there: no reload meanwhile (D0534).
  const busy = useRef<(() => void) | undefined>(undefined);
  const free = () => (busy.current?.(), void (busy.current = undefined));
  useEffect(() => () => {
    free();
    if (!rec.current) return;
    // The chat went away while one was speaking: nobody listens or looks on any more.
    for (const t of rec.current.stream.getTracks()) t.stop();
    rec.current = undefined;
    talkPoints.end();
    talkInk.end();
  }, []);

  const start = useCallback(async () => {
    if (rec.current || !client) return;
    const stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } });
    const recorder = new MediaRecorder(stream);
    const chunks: Blob[] = [];
    recorder.ondataavailable = (e) => e.data.size && chunks.push(e.data);
    recorder.start();
    free();
    busy.current = pageBusy();
    rec.current = { recorder, chunks, stream };
    setState("listening");
  }, [client]);

  const stop = useCallback(async (words = false): Promise<{ text: string; words?: SpokenWord[] }> => {
    const r = rec.current;
    if (!r || !client) return { text: "" };
    rec.current = undefined;
    const done = new Promise<void>((res) => (r.recorder.onstop = () => res()));
    r.recorder.stop();
    await done;
    for (const t of r.stream.getTracks()) t.stop();
    const blob = new Blob(r.chunks, { type: r.recorder.mimeType || "audio/webm" });
    if (blob.size < 1000) {
      setState("idle");
      free();
      return { text: "" }; // a tap, not speech
    }
    setState("transcribing");
    try {
      const res = await client.call("voice.transcribe", { audio: toBase64(await blob.arrayBuffer()), mime: blob.type, ...(words ? { words } : {}) });
      return { text: res.text, ...(res.words?.length ? { words: res.words } : {}) };
    } finally {
      setState("idle");
      free();
    }
  }, [client]);

  return { state, start, stop };
}
