/**
 * The camera of the chat and the rooms (D0144, Qixi Q0390): one window over the whole screen for photos, a video and codes.
 *
 * Photo: tap, several in a row, retake, use. Video: a minute at most, looked at before it goes. Scan: a barcode or QR code held
 * between the corners. It opens the camera at the back; Flip changes to the other one. Zoom by the slider or two fingers, light
 * and focus at a tap where the phone lets a page do that. "Phone's camera" opens the phone's own camera app for a photo.
 * Where the browser blocks the camera (plain http on the LAN), it says why and how to fix it.
 */
import type { Symbology } from "@zhinu/core";
import { type PointerEvent as Pointer, useCallback, useEffect, useRef, useState } from "react";
import { pageBusy } from "../reconnect.ts";
import { cameraBlockedWhy, canOpenCamera, touchScreen } from "./camera.ts";
import { canFocus, capsOf, clock, focusAt, frame, nextCamera, openCamera, record, type Recording, SCAN_BOX, scanCodes, setLensZoom, setTorch, type Side, sideOf, stopStream, type Video, VIDEO_BYTES, videoSeconds, videoType, type Zoom, zoomOf } from "./lens.ts";

export type { Video as CameraVideo } from "./lens.ts";
type Mode = "photo" | "video" | "scan";
const NAMES: Record<Mode, string> = { photo: "Photo", video: "Video", scan: "Scan" };

export function CameraCapture({ onDone, fit = 8, onVideo, videoBytes = VIDEO_BYTES, onScan, scanHint, onClose }: {
  onDone: (shots: Blob[]) => void;
  /** How many more things go with the message: no photo is taken that has no place. */
  fit?: number;
  /** Undefined: no videos where this one goes. */
  /** With the photos taken before it. A reason when they don't all fit into the message: nothing is taken then, and the video stays here. `only`: it goes in place of all else. */
  onVideo?: (v: Video, photos: Blob[], only: boolean) => Promise<string | undefined>;
  /** The most one may have there. */
  videoBytes?: number;
  /** Undefined: codes mean nothing there. */
  onScan?: (text: string, symbology?: Symbology) => void;
  /** What a code does there. */
  scanHint?: string;
  onClose: () => void;
}) {
  const video = useRef<HTMLVideoElement>(null), file = useRef<HTMLInputElement>(null), pic = useRef<HTMLDivElement>(null);
  const [mode, setMode] = useState<Mode>("photo");
  const [stream, setStream] = useState<MediaStream>();
  const [size, setSize] = useState<{ w: number; h: number }>();
  const [shots, setShots] = useState<{ blob: Blob; url: string }[]>([]);
  const [error, setError] = useState<string>(), [said, setSaid] = useState<string>();
  const [light, setLight] = useState<boolean>(), [other, setOther] = useState(false), [side, setSide] = useState<Side>();
  const [zoom, setZoom] = useState<Zoom>({ min: 1, max: 1, lens: false }), [at, setAt] = useState(1);
  const [flash, setFlash] = useState(false), [ring, setRing] = useState<{ x: number; y: number }>();
  const [code, setCode] = useState<string>();
  const [sound, setSound] = useState(true), [rec, setRec] = useState<{ r: Recording; from: number; cutting: boolean } | "starting">(), [now, setNow] = useState(0);
  const [clip, setClip] = useState<Video & { url: string }>();
  // What runs outside of a drawing asks for the newest.
  const live = useRef({ want: { side: "environment" } as Parameters<typeof openCamera>[0], zoom: 1, stream: undefined as MediaStream | undefined, turn: 0, gone: false, rec: undefined as Recording | undefined, urls: new Set<string>() }).current;
  const [full, setFull] = useState<string>(), [giving, setGiving] = useState(false);
  live.zoom = zoom.lens ? 1 : at;
  const track = stream?.getVideoTracks()[0], ready = !!stream && !!size, recording = !!rec, mirrored = side === "user";
  const modes = (["photo", ...(onVideo && videoType() ? ["video"] : []), ...(onScan ? ["scan"] : [])] as Mode[]);
  const url = (b: Blob) => { const u = URL.createObjectURL(b); live.urls.add(u); return u; };

  const close = useCallback(() => { live.turn++; if (live.stream) stopStream(live.stream); live.stream = undefined; setStream(undefined); setSize(undefined); setRing(undefined); }, [live]);
  const start = useCallback(async (want: Parameters<typeof openCamera>[0]) => {
    // A phone opens one camera at a time.
    close();
    const turn = live.turn;
    live.want = want;
    try {
      const s = await openCamera(want);
      if (live.gone || turn !== live.turn) return stopStream(s);
      live.stream = s;
      const t = s.getVideoTracks()[0], z = zoomOf(t);
      setStream(s);
      setError(undefined);
      setSide(sideOf(s));
      setZoom(z);
      setAt(z.lens ? Math.max(z.min, (t?.getSettings?.() as { zoom?: number }).zoom ?? z.min) : 1);
      setLight(capsOf(t).torch ? false : undefined);
      const next = await nextCamera(s);
      if (turn === live.turn) setOther(!!next);
    } catch (e) {
      if (!live.gone && turn === live.turn) setError((e as Error).name === "NotAllowedError" ? "The camera wasn't allowed. Allow it for this page in the browser's site settings." : `Camera: ${(e as Error).message}`);
    }
  }, [close, live]);

  // Its photos are only here until they are used: no reload meanwhile (D0534).
  useEffect(() => pageBusy(), []);
  useEffect(() => {
    live.gone = false;
    if (canOpenCamera()) void start({ side: "environment" });
    else setError(window.isSecureContext ? undefined : cameraBlockedWhy());
    // The phone took it away for another app: open it again when this one is looked at.
    const seen = () => {
      // Out of sight nothing is filmed or heard: what there is stays.
      if (document.visibilityState !== "visible") return live.rec?.stop();
      if (live.stream?.getVideoTracks()[0]?.readyState === "ended") void start(live.want);
    };
    document.addEventListener("visibilitychange", seen);
    return () => {
      document.removeEventListener("visibilitychange", seen);
      live.gone = true;
      live.rec?.stop();
      close();
      for (const u of live.urls) URL.revokeObjectURL(u);
      live.urls.clear();
    };
  }, [start, close, live]);
  useEffect(() => {
    const v = video.current;
    if (!v || !stream) return;
    v.srcObject = stream;
    void v.play().catch(() => undefined);
  }, [stream, clip]);
  useEffect(() => {
    if (mode !== "scan" || !ready || code !== undefined || !onScan) return;
    let t: ReturnType<typeof setTimeout> | undefined;
    const stop = scanCodes(video.current!, () => live.zoom, (text, symbology) => {
      setCode(text);
      navigator.vibrate?.(40);
      // The corners say that it was read before the window goes.
      t = setTimeout(() => { if (live.gone) return; if (shots.length) onDone(shots.map((x) => x.blob)); onScan(text, symbology); onClose(); }, 450);
    });
    return () => { stop(); clearTimeout(t); setCode(undefined); };
  }, [mode, ready]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!rec || rec === "starting") return;
    const t = setInterval(() => setNow((performance.now() - rec.from) / 1000), 200);
    return () => clearInterval(t);
  }, [rec]);

  const measured = () => { const v = video.current; if (v?.videoWidth) setSize((s) => (s?.w === v.videoWidth && s.h === v.videoHeight ? s : { w: v.videoWidth, h: v.videoHeight })); };
  const zoomTo = (z: number) => {
    // A video that takes the camera's picture as it is can't be cut in the middle of it.
    if (rec && (rec === "starting" || (!rec.cutting && !zoom.lens))) return;
    const to = Math.min(zoom.max, Math.max(zoom.min, z));
    setAt(to);
    setRing(undefined);
    if (zoom.lens && track) void setLensZoom(track, to).catch(() => undefined);
  };
  const take = () => {
    const v = video.current;
    if (!v?.videoWidth) return;
    if (shots.length >= fit) return setSaid(shots.length ? `No more than ${fit === 1 ? "this one fits" : `these ${fit} fit`} into the message.` : "The message is full: send it first.");
    setFlash(true);
    setTimeout(() => setFlash(false), 120);
    frame(v, live.zoom).toBlob((b) => b && !live.gone && setShots((s) => [...s, { blob: b, url: url(b) }].slice(0, fit)), "image/jpeg", 0.92);
  };
  const film = async () => {
    if (rec) return rec === "starting" ? undefined : rec.r.stop();
    if (!stream || !video.current) return;
    setSaid(undefined);
    setNow(0);
    setRec("starting");
    try {
      const cutting = !zoom.lens && at > 1, r = await record(video.current, stream, { zoom: () => live.zoom, cutting, sound, most: videoBytes });
      if (live.gone) return r.stop();
      live.rec = r;
      // Gone out of sight while the microphone was asked for.
      if (document.visibilityState !== "visible") r.stop();
      setRec({ r, from: performance.now(), cutting });
      const v = await r.done;
      if (!live.gone) (close(), setClip({ ...v, url: url(v.blob) })); // the camera is off while it is looked at
    } catch (e) {
      if (!live.gone) setSaid(`Video: ${(e as Error).message}`);
    } finally {
      live.rec = undefined;
      if (!live.gone) setRec(undefined);
    }
  };
  /** The window goes once the message has it. */
  const give = async (v: Video) => {
    setGiving(true);
    setSaid(undefined);
    let why: string | undefined;
    try { why = await onVideo!(v, full ? [] : shots.map((x) => x.blob), !!full); } catch (e) {
      // Not for want of room: it can be tried again, and nothing else has to go.
      if (!live.gone) (setGiving(false), setSaid(`It wasn't added: ${(e as Error).message}`));
      return;
    }
    if (live.gone) return;
    setGiving(false);
    if (why) setFull(why);
    else onClose();
  };
  const lit = async () => {
    if (!track || light === undefined) return;
    try { await setTorch(track, !light); setLight(!light); } catch { setLight(undefined); }
  };
  const flip = async () => { const next = stream && await nextCamera(stream); if (next) await start(next); };

  // One finger: where to be sharp. Two: how near.
  const fingers = useRef(new Map<number, { x: number; y: number }>()).current, pinch = useRef<{ apart: number; from: number } | undefined>(undefined), down = useRef<{ x: number; y: number } | undefined>(undefined);
  const apart = () => { const [a, b] = [...fingers.values()]; return Math.hypot(a!.x - b!.x, a!.y - b!.y) || 1; };
  const press = (e: Pointer) => {
    fingers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    down.current = fingers.size === 1 ? { x: e.clientX, y: e.clientY } : undefined;
    pinch.current = fingers.size === 2 ? { apart: apart(), from: at } : undefined;
  };
  const move = (e: Pointer) => {
    if (!fingers.has(e.pointerId)) return;
    fingers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pinch.current && fingers.size === 2) zoomTo(pinch.current.from * (apart() / pinch.current.apart));
  };
  const lift = (e: Pointer) => {
    const from = down.current, box = pic.current?.getBoundingClientRect();
    fingers.delete(e.pointerId);
    pinch.current = down.current = undefined;
    if (e.type !== "pointerup" || !from || !box || !track || !canFocus(track) || Math.hypot(e.clientX - from.x, e.clientY - from.y) > 12) return;
    const x = (e.clientX - box.left) / box.width, y = (e.clientY - box.top) / box.height, z = live.zoom;
    setRing({ x, y });
    setTimeout(() => setRing((r) => (r?.x === x && r.y === y ? undefined : r)), 1200);
    void focusAt(track, 0.5 + ((mirrored ? 1 - x : x) - 0.5) / z, 0.5 + (y - 0.5) / z).catch(() => setRing(undefined));
  };

  const phones = (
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
        if (!list.length) return;
        onDone([...shots.map((x) => x.blob), ...list]);
        onClose();
      }}
    />
  );
  if (clip) return (
    <div className="camera" role="dialog" aria-label="Camera">
      {/* No words to it: it is what the person just filmed. */}
      <div className="camera-view"><video src={clip.url} controls playsInline aria-label="The video" /></div>
      {full && <p className="camera-said" role="alert">{full} Use only this video, or cancel and send first what waits.</p>}
      {said && <p className="camera-said" role="alert">{said}</p>}
      <p className="camera-said">{clock(clip.seconds)}{clip.sound ? "" : ", without sound"}</p>
      <div className="camera-bar">
        <button type="button" className="mini" disabled={giving} onClick={onClose}>Cancel</button>
        <button type="button" className="mini" disabled={giving} onClick={() => { URL.revokeObjectURL(clip.url); live.urls.delete(clip.url); setClip(undefined); setFull(undefined); void start(live.want); }}>Film again</button>
        <button type="button" className="primary" disabled={giving} onClick={() => void give(clip)}>{full ? "Use only this video" : shots.length ? `Use video and ${shots.length} photo${shots.length === 1 ? "" : "s"}` : "Use video"}</button>
      </div>
    </div>
  );
  const a = size ? size.w / size.h : 16 / 9;
  return (
    <div className="camera" role="dialog" aria-label="Camera">
      <div className="camera-view">
        {stream ? (
          <div ref={pic} className="camera-pic" style={{ aspectRatio: a, width: `min(100cqw, calc(100cqh * ${a}))` }} onPointerDown={press} onPointerMove={move} onPointerUp={lift} onPointerCancel={lift} onPointerLeave={lift}>
            <video ref={video} muted playsInline aria-label="Camera view" style={{ transform: `scale(${mirrored ? -live.zoom : live.zoom}, ${live.zoom})` }} onLoadedData={measured} onPlaying={measured} onResize={measured} />
            {ring && <span className="camera-ring" style={{ left: `${ring.x * 100}%`, top: `${ring.y * 100}%` }} />}
            {mode === "scan" && <div className={`camera-scan${code === undefined ? "" : " read"}`} style={{ width: `${SCAN_BOX * Math.min(1, 1 / a) * 100}%` }}><i /><i /><i /><i /></div>}
          </div>
        ) : (
          <div className="camera-none">
            {error ? <p>{error}</p> : <p>{canOpenCamera() ? "Opening the camera…" : "This browser can't show the camera here."}</p>}
            {(error || !canOpenCamera()) && <button className="primary" type="button" onClick={() => file.current?.click()}>Use the phone's camera app</button>}
          </div>
        )}
        {phones}
        {flash && <div className="camera-flash" />}
        {stream && (
          <div className="camera-tools">
            {other && !recording && <button type="button" className="chip" title="The camera on the other side" onClick={() => void flip()}>Flip</button>}
            {light !== undefined && <button type="button" className={`chip${light ? " on" : ""}`} aria-pressed={light} onClick={() => void lit()}>Light</button>}
            {mode === "video" && !recording && <button type="button" className={`chip${sound ? " on" : ""}`} aria-pressed={sound} title="Whether the microphone records too" onClick={() => setSound(!sound)}>{sound ? "Sound on" : "Sound off"}</button>}
            {recording && <span className="camera-time" role="timer">{clock(now)} of {clock(videoSeconds(videoBytes))} at most</span>}
            {mode === "photo" && touchScreen && <button type="button" className="chip" title="Opens the camera app of this phone, with all that it can do" onClick={() => file.current?.click()}>Phone's camera</button>}
          </div>
        )}
      </div>
      {ready && zoom.max > zoom.min && (
        <label className="camera-zoom">
          <input type="range" aria-label="Zoom" min={zoom.min} max={zoom.max} step={0.1} value={at} onChange={(e) => zoomTo(Number(e.target.value))} />
          <span>{(at / zoom.min).toFixed(1)}×</span>
        </label>
      )}
      {said && <p className="camera-said" role="alert">{said}</p>}
      {mode === "scan" && <p className="camera-said" role="status">{code !== undefined ? `Read: ${code.length > 80 ? `${code.slice(0, 80)}…` : code}` : `Hold a barcode or QR code between the corners.${scanHint ? ` ${scanHint}` : ""}`}</p>}
      {shots.length > 0 && mode === "photo" && (
        <div className="camera-shots" aria-label="Photos taken">
          {shots.map((x, i) => (
            <figure key={x.url}>
              <img src={x.url} alt={`Photo ${i + 1}`} />
              <button type="button" className="close" aria-label={`Retake photo ${i + 1}`} onClick={() => setShots((s) => s.filter((y) => y !== x))}>×</button>
            </figure>
          ))}
        </div>
      )}
      {modes.length > 1 && (
        <div className="camera-modes" role="radiogroup" aria-label="What the camera does">
          {modes.map((m) => <button key={m} type="button" role="radio" aria-checked={mode === m} className={`chip${mode === m ? " on" : ""}`} disabled={recording} onClick={() => { setSaid(undefined); setMode(m); }}>{NAMES[m]}</button>)}
        </div>
      )}
      <div className="camera-bar">
        <button type="button" className="mini" onClick={onClose}>Cancel</button>
        {mode === "photo" && <button type="button" className="camera-shutter" aria-label="Take photo" disabled={!ready} title={stream && !ready ? "Waiting for the camera's first picture" : undefined} onClick={take} />}
        {mode === "video" && <button type="button" className={`camera-shutter film${recording ? " on" : ""}`} aria-label={recording ? "Stop filming" : "Film"} disabled={!ready || rec === "starting"} onClick={() => void film()} />}
        {shots.length || mode === "photo" ? <button type="button" className="primary" disabled={!shots.length || recording} onClick={() => { onDone(shots.map((x) => x.blob)); onClose(); }}>{shots.length ? `Use ${shots.length} photo${shots.length === 1 ? "" : "s"}` : "Use"}</button> : <span className="camera-space" />}
      </div>
    </div>
  );
}
