/**
 * The chat's camera (D0144), made for technicians on a phone: the rear
 * camera full screen, tap to take a photo (several in a row), retake, send.
 * Shared by Zhinü's and Niulang's chats (moved to @qixi/workbench in batch 10, D0234).
 * Torch where the phone has one. Where the page can't open the camera itself
 * (no getUserMedia), the system camera through a file input
 * (`capture="environment"`); where the browser blocks it (plain http on the
 * LAN), says why and how to fix it.
 */
import { useEffect, useRef, useState } from "react";
import { pageBusy } from "../reconnect.ts";
import { cameraBlockedWhy, canOpenCamera } from "./camera.ts";

export function CameraCapture({ onDone, onClose }: { onDone: (shots: Blob[]) => void; onClose: () => void }) {
  const video = useRef<HTMLVideoElement>(null);
  const file = useRef<HTMLInputElement>(null);
  const [stream, setStream] = useState<MediaStream>();
  const [shots, setShots] = useState<{ blob: Blob; url: string }[]>([]);
  const [error, setError] = useState<string>();
  const [torch, setTorch] = useState<boolean | undefined>(undefined);
  const [flash, setFlash] = useState(false);
  // The first frame: until then a photo would be empty (videoWidth 0), so the shutter waits for it.
  const [ready, setReady] = useState(false);

  // Its photos are only here until they are used: no reload meanwhile (D0534).
  useEffect(() => pageBusy(), []);
  useEffect(() => {
    if (!canOpenCamera()) {
      setError(window.isSecureContext ? undefined : cameraBlockedWhy());
      return;
    }
    let s: MediaStream | undefined, gone = false;
    navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: "environment" }, width: { ideal: 1920 }, height: { ideal: 1080 } }, audio: false }).then(
      (got) => {
        if (gone) return got.getTracks().forEach((t) => t.stop());
        s = got;
        setStream(got);
        const caps = (got.getVideoTracks()[0]?.getCapabilities?.() ?? {}) as { torch?: boolean };
        setTorch(caps.torch ? false : undefined);
      },
      (e: Error) => setError(e.name === "NotAllowedError" ? "The camera wasn't allowed. Allow it for this page in the browser's site settings." : `Camera: ${e.message}`),
    );
    return () => {
      gone = true;
      s?.getTracks().forEach((t) => t.stop());
    };
  }, []);
  useEffect(() => {
    if (video.current && stream) {
      video.current.srcObject = stream;
      void video.current.play().catch(() => undefined);
    }
  }, [stream]);
  useEffect(() => () => shots.forEach((x) => URL.revokeObjectURL(x.url)), []); // eslint-disable-line react-hooks/exhaustive-deps

  const take = () => {
    const v = video.current;
    if (!v || !v.videoWidth) return;
    const c = document.createElement("canvas");
    c.width = v.videoWidth;
    c.height = v.videoHeight;
    c.getContext("2d")!.drawImage(v, 0, 0);
    setFlash(true);
    setTimeout(() => setFlash(false), 120);
    c.toBlob((b) => b && setShots((s) => [...s, { blob: b, url: URL.createObjectURL(b) }].slice(-8)), "image/jpeg", 0.92);
  };
  const toggleTorch = async () => {
    const t = stream?.getVideoTracks()[0];
    if (!t || torch === undefined) return;
    try {
      await t.applyConstraints({ advanced: [{ torch: !torch } as MediaTrackConstraintSet] });
      setTorch(!torch);
    } catch {
      setTorch(undefined);
    }
  };
  const done = () => {
    onDone(shots.map((x) => x.blob));
    onClose();
  };

  return (
    <div className="camera" role="dialog" aria-label="Camera">
      <div className="camera-view">
        {stream ? <video ref={video} muted playsInline aria-label="Camera view" onClick={take} onLoadedData={() => setReady(true)} onPlaying={() => setReady(true)} /> : (
          <div className="camera-none">
            {error ? <p>{error}</p> : <p>{canOpenCamera() ? "Opening the camera…" : "This browser can't show the camera here."}</p>}
            <button className="primary" type="button" onClick={() => file.current?.click()}>Use the phone's camera app</button>
            <input
              data-kept
              ref={file}
              type="file"
              accept="image/*"
              capture="environment"
              multiple
              hidden
              aria-label="Take a photo with the camera app"
              onChange={(e) => {
                const list = [...(e.target.files ?? [])];
                if (list.length) {
                  onDone(list);
                  onClose();
                }
              }}
            />
          </div>
        )}
        {flash && <div className="camera-flash" />}
      </div>
      {shots.length > 0 && (
        <div className="camera-shots" aria-label="Photos taken">
          {shots.map((x, i) => (
            <figure key={x.url}>
              <img src={x.url} alt={`Photo ${i + 1}`} />
              <button type="button" className="close" aria-label={`Retake photo ${i + 1}`} onClick={() => setShots((s) => s.filter((y) => y !== x))}>×</button>
            </figure>
          ))}
        </div>
      )}
      <div className="camera-bar">
        <button type="button" className="mini" onClick={onClose}>Cancel</button>
        {torch !== undefined && <button type="button" className={`chip${torch ? " on" : ""}`} aria-pressed={torch} onClick={() => void toggleTorch()}>Torch</button>}
        <button type="button" className="camera-shutter" aria-label="Take photo" disabled={!stream || !ready} title={stream && !ready ? "Waiting for the camera's first picture" : undefined} onClick={take} />
        <button type="button" className="primary" disabled={!shots.length} onClick={done}>{shots.length ? `Use ${shots.length} photo${shots.length === 1 ? "" : "s"}` : "Use"}</button>
      </div>
    </div>
  );
}
