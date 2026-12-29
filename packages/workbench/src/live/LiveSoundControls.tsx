/** Sound on or off, volume and mute for the buzzers of a live run (D0533): the same in Zhinü and Niulang. Nothing where the circuit has no buzzer. */
import type { LiveState } from "@zhinu/core";
import { useEffect, useRef, useSyncExternalStore } from "react";
import { type LiveSoundPlayer, pageSound, soundSettings } from "./live-sound.ts";

export const SOUND_WORDS = "The pitch follows the program. How loud a buzzer is and what it sounds like aren't simulated.";

/** `listen`: every state of the run as it comes, apart from what is drawn. */
export function LiveSoundControls({ state, listen }: { state: LiveState | null; listen(f: (s: LiveState | null) => void): () => void }) {
  const box = useRef<HTMLSpanElement>(null);
  const set = useSyncExternalStore(pageSound.subscribe, soundSettings);
  const refs = Object.entries(state?.parts ?? {}).filter(([, p]) => p.sound).map(([r]) => r);
  const any = refs.length > 0;
  const hear = useRef(listen);
  hear.current = listen;
  useEffect(() => {
    if (!any) return;
    const here = pageSound.join((f) => hear.current(f));
    (window as unknown as { __qixiSound?: LiveSoundPlayer | undefined }).__qixiSound = pageSound.player; // the browser tests read the audio graph here
    const see = new IntersectionObserver((e) => here.seen(e.at(-1)!.isIntersecting));
    see.observe(box.current!);
    return () => (see.disconnect(), here.leave());
  }, [any]);
  if (!any) return null;
  const change = (x: Partial<ReturnType<typeof soundSettings>>) => pageSound.set(x);
  return (
    <span className="run-controls" ref={box} role="group" aria-label="Sound" data-testid="live-sound">
      <button type="button" className={`chip${set.on ? " on" : ""}`} aria-pressed={set.on} title={SOUND_WORDS} onClick={() => change({ on: !set.on })}>{set.on ? "Sound on" : "Sound off"}</button>
      {set.on && (
        <>
          <label className="small">Volume <input type="range" min={0} max={1} step={0.05} value={set.volume} aria-label="Volume" onChange={(e) => change({ volume: Number(e.target.value), muted: false })} /></label>
          <button type="button" className={`chip${set.muted ? " on" : ""}`} aria-pressed={set.muted} onClick={() => change({ muted: !set.muted })}>{set.muted ? "Unmute" : "Mute"}</button>
          <span className="muted small">{SOUND_WORDS}</span>
        </>
      )}
    </span>
  );
}
