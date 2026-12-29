/**
 * The unit chip in the chat header (D0070): the scanned unit at a glance,
 * and a panel with everything the chat was told, where each value came from,
 * and fields to correct it. Works with no model and offline.
 *
 * Shown only while a unit is set (batch 23 item 2, D0444): there is no "Scan unit" call to action any more. A unit
 * is set by a scanner anywhere in the app, by typing or scanning its code into the chat (chat-scan.ts), by a photo
 * of its label through the chat's +, or by "Scan with camera" in that + menu (`CameraScan` below).
 */
import type { ContextSource, SessionClient, UnitContext } from "@zhinu/core";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { cameraSupport, scanWithCamera } from "./camera.ts";
import { unitStore } from "./store.ts";
import "./unit.css";

const srcText = (s: ContextSource) => (s.adapter === "manual" ? `corrected by ${s.by ?? "you"}` : s.ref ? `${s.adapter} · ${s.ref.split("/").pop()}` : s.adapter);

function Src({ s }: { s: ContextSource }) {
  return <span className={`unit-src${s.adapter === "manual" ? " unit-src-manual" : ""}`} title={`${s.adapter}${s.ref ? ` (${s.ref})` : ""}, ${s.at}`}>{srcText(s)}</span>;
}

/** A value the person can correct in place; saved on Enter or leaving the field. */
function Edit({ value, label, onSave }: { value: string | undefined; label: string; onSave(v: string): void }) {
  const [v, setV] = useState(value ?? "");
  useEffect(() => setV(value ?? ""), [value]);
  const save = () => v.trim() !== (value ?? "") && v.trim() && onSave(v.trim());
  return (
    <input className="unit-edit" aria-label={label} value={v} placeholder="–" onChange={(e) => setV(e.target.value)} onBlur={save} onKeyDown={(e) => e.key === "Enter" && (e.currentTarget as HTMLInputElement).blur()} />
  );
}

function chipText(ctx: UnitContext): string {
  const step = ctx.productionStep ? ` · ${ctx.productionStep.name}${ctx.productionStep.index ? ` ${ctx.productionStep.index}/${ctx.productionStep.of ?? "?"}` : ""}` : "";
  const fails = ctx.latestTests.filter((t) => t.result === "fail" || t.result === "error").length;
  return `${ctx.unit.serial}${ctx.unit.revision ? ` rev ${ctx.unit.revision}` : ""}${step}${fails ? ` · ${fails} failed` : ""}`;
}

export function UnitChip({ client }: { client?: SessionClient }) {
  const ctx = useSyncExternalStore((f) => unitStore.subscribe(f), () => unitStore.ctx);
  const error = useSyncExternalStore((f) => unitStore.subscribe(f), () => unitStore.error);
  const scans = useSyncExternalStore((f) => unitStore.subscribe(f), () => unitStore.scans);
  const [open, setOpen] = useState(false);
  useEffect(() => unitStore.attach(client), [client]);
  // A scan briefly highlights the chip.
  const [flash, setFlash] = useState(false);
  useEffect(() => {
    if (!scans) return;
    setFlash(true);
    const t = setTimeout(() => setFlash(false), 900);
    return () => clearTimeout(t);
  }, [scans]);

  const warn = (ctx?.warnings.length ?? 0) > 0;
  if (!ctx && !error && !open) return null;
  return (
    <span className="unit-wrap">
      <button
        className={`mini unit-chip${ctx ? " unit-chip-set" : ""}${warn ? " unit-chip-warn" : ""}${flash ? " unit-chip-flash" : ""}`}
        aria-label="Unit"
        aria-expanded={open}
        title={ctx ? `${chipText(ctx)}${warn ? `\n⚠ ${ctx.warnings.join("\n⚠ ")}` : ""}\nClick for everything the chat knows about this unit` : `${error ?? ""}\nClick to try another code`}
        onClick={() => setOpen((o) => !o)}
      >
        {ctx ? <>Unit: {chipText(ctx)}{warn ? " (warning)" : ""}</> : error ? "Scan failed" : "Unit"}
      </button>
      {open && <UnitPanel ctx={ctx} error={error} onClose={() => setOpen(false)} live={!!client} />}
    </span>
  );
}

/** "Scan with camera" from the chat's + menu (D0444): reads a traveler's barcode live, sets the unit, closes. */
export function CameraScan({ onClose }: { onClose(): void }) {
  const [camError, setCamError] = useState<string>();
  const video = useRef<HTMLVideoElement>(null);
  const support = cameraSupport();
  useEffect(() => {
    if (!support.ok || !video.current) return;
    let stop: (() => void) | undefined;
    scanWithCamera(video.current, (t, sym) => {
      onClose();
      void unitStore.scan(t, "camera", sym);
    }).then((s) => (stop = s), (e: Error) => setCamError(e.message));
    return () => stop?.();
  }, []);
  return (
    <div className="unit-scan chat-camera-scan" role="dialog" aria-label="Scan with camera">
      {support.ok ? <video ref={video} className="unit-video" aria-label="Camera" /> : <p className="unit-warn">{support.why ?? "No camera here."}</p>}
      {camError && <p className="unit-warn">Camera: {camError}</p>}
      <p className="muted">Hold the traveler's barcode or QR code in view; the unit is set when it's read.</p>
      <button type="button" className="mini" onClick={onClose}>Cancel</button>
    </div>
  );
}

function ScanBar({ live }: { live: boolean }) {
  const [text, setText] = useState("");
  const [camera, setCamera] = useState(false);
  const [camError, setCamError] = useState<string>();
  const video = useRef<HTMLVideoElement>(null);
  const support = cameraSupport();
  useEffect(() => {
    if (!camera || !video.current) return;
    let stop: (() => void) | undefined;
    scanWithCamera(video.current, (t, sym) => {
      setCamera(false);
      void unitStore.scan(t, "camera", sym);
    }).then((s) => (stop = s), (e: Error) => {
      setCamError(e.message);
      setCamera(false);
    });
    return () => stop?.();
  }, [camera]);
  return (
    <div className="unit-scan">
      <form onSubmit={(e) => { e.preventDefault(); void unitStore.scan(text, "typed"); setText(""); }}>
        <input data-scan-field aria-label="Scan field" placeholder="Scan or type the traveler code" value={text} onChange={(e) => setText(e.target.value)} />
        <button className="mini" type="submit" disabled={!text.trim()}>Look up</button>
        <button className="mini" type="button" onClick={() => { setCamError(undefined); setCamera((c) => !c); }} disabled={!support.ok} title={support.why ?? "Scan with the camera"}>
          Camera
        </button>
      </form>
      {camera && <video ref={video} className="unit-video" aria-label="Camera" />}
      {camError && <p className="unit-warn">Camera: {camError}</p>}
      {!live && <p className="muted">Offline: Zhinü reads what the barcode says; lookups in files and test logs need the Qixi server.</p>}
    </div>
  );
}

function UnitPanel({ ctx, error, onClose, live }: { ctx: UnitContext | null; error?: string; onClose(): void; live: boolean }) {
  return (
    <div className="unit-panel" role="dialog" aria-label="Unit context">
      <div className="unit-panel-head">
        <strong>Unit on the bench</strong>
        <span className="muted">what the chat knows; correct anything that's wrong</span>
        <button className="mini" onClick={onClose} aria-label="Close">Close</button>
      </div>
      <ScanBar live={live} />
      {error && <p className="unit-warn">{error}</p>}
      {!ctx ? (
        <p className="muted">No unit yet. Scan its traveler with a USB or Bluetooth scanner anywhere in Zhinü or into the chat (no setup), type the code above or in the chat, or use the camera (the chat's +).</p>
      ) : (
        <>
          {ctx.warnings.map((w) => (
            <p key={w} className="unit-warn">⚠ {w}</p>
          ))}
          <table className="unit-table">
            <tbody>
              <tr><th>Unit</th><td><Edit label="Unit serial" value={ctx.unit.serial} onSave={(serial) => void unitStore.correct({ unit: { serial } })} /></td><td rowSpan={3}><Src s={ctx.unit.source} /></td></tr>
              <tr><th>Product</th><td><Edit label="Product" value={ctx.unit.product} onSave={(product) => void unitStore.correct({ unit: { product } })} /></td></tr>
              <tr><th>Revision</th><td><Edit label="Unit revision" value={ctx.unit.revision} onSave={(revision) => void unitStore.correct({ unit: { revision } })} /></td></tr>
              <tr>
                <th>Step</th>
                <td>
                  <Edit label="Production step" value={ctx.productionStep?.name} onSave={(name) => void unitStore.correct({ productionStep: { ...ctx.productionStep, name } })} />
                  {ctx.productionStep?.index ? <span className="muted"> {ctx.productionStep.index} of {ctx.productionStep.of ?? "?"}</span> : null}
                  {ctx.productionStep?.station ? <span className="muted"> at {ctx.productionStep.station}</span> : null}
                </td>
                <td>{ctx.productionStep && <Src s={ctx.productionStep.source} />}</td>
              </tr>
              {Object.entries(ctx.extra).map(([k, v]) => (
                <tr key={k}><th>{k}</th><td>{v.value}</td><td><Src s={v.source} /></td></tr>
              ))}
            </tbody>
          </table>

          <h4>Boards</h4>
          {ctx.boards.length === 0 && <p className="muted">None known for this unit.</p>}
          {ctx.boards.map((b) => (
            <div key={b.serial} className={`unit-board${b.match?.warning ? " unit-board-warn" : ""}`} data-board={b.serial}>
              <div>
                <strong>{b.serial}</strong>{b.position ? <span className="muted"> · {b.position}</span> : null} <Src s={b.source} />
              </div>
              <div className="unit-board-fields">
                <label>design <Edit label={`Board ${b.serial} design`} value={b.design} onSave={(design) => void unitStore.correct({ boards: [{ serial: b.serial, design }] })} /></label>
                <label>rev <Edit label={`Board ${b.serial} revision`} value={b.revision} onSave={(revision) => void unitStore.correct({ boards: [{ serial: b.serial, revision }] })} /></label>
                <label>variant <Edit label={`Board ${b.serial} variant`} value={b.variant} onSave={(variant) => void unitStore.correct({ boards: [{ serial: b.serial, variant }] })} /></label>
                <label>firmware <Edit label={`Board ${b.serial} firmware`} value={b.firmware} onSave={(firmware) => void unitStore.correct({ boards: [{ serial: b.serial, firmware }] })} /></label>
              </div>
              <div className="muted">
                {b.match?.designId ? <>shown as <strong>{b.match.label}</strong>{b.match.revision ? ` rev ${b.match.revision}` : ""}{b.match.variant ? ` (${b.match.variant})` : ""}{b.match.exact ? " ✓" : ""}</> : "no design chosen"}
              </div>
            </div>
          ))}

          <h4>Latest tests</h4>
          {ctx.latestTests.length === 0 && <p className="muted">No test logs found for this unit.</p>}
          {ctx.latestTests.length > 0 && (
            <table className="unit-table unit-tests">
              <tbody>
                {ctx.latestTests.slice(0, 30).map((t, i) => (
                  <tr key={`${t.testId}-${t.at}-${i}`} className={`unit-test-${t.result}`}>
                    <td>{t.result.toUpperCase()}</td>
                    <td>{t.testId}</td>
                    <td>{t.measured !== undefined ? `${t.measured}${t.unit ? ` ${t.unit}` : ""}` : ""}</td>
                    <td className="muted">{t.limits ? `${t.limits.low ?? "–"} … ${t.limits.high ?? "–"}` : ""}</td>
                    <td className="muted" title={t.logFile}>{t.station ?? ""} {t.at?.replace("T", " ").replace(/:\d\d(\.\d+)?Z$/, "") ?? ""}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}

          <h4>You</h4>
          {ctx.person ? (
            <table className="unit-table">
              <tbody>
                <tr><th>Who</th><td>{ctx.person.name ?? ctx.person.id}{ctx.person.role ? ` · ${ctx.person.role}` : ""}</td><td><Src s={ctx.person.source} /></td></tr>
                <tr><th>Level</th><td><Edit label="Your level" value={ctx.person.level} onSave={(level) => void unitStore.setProfile({ level })} /></td><td /></tr>
                <tr>
                  <th>Preferences</th>
                  <td>
                    <Edit
                      label="Your preferences"
                      value={Object.entries(ctx.person.preferences).map(([k, v]) => `${k}: ${v}`).join("; ")}
                      onSave={(text) => void unitStore.setProfile({ preferences: Object.fromEntries(text.split(";").map((p) => p.split(":")).filter((p) => p[0]?.trim()).map(([k, ...v]) => [k!.trim(), v.join(":").trim() || "yes"])) })}
                    />
                  </td>
                  <td />
                </tr>
              </tbody>
            </table>
          ) : (
            <p className="muted">{live ? "Your profile isn't set." : "Offline: no profile."}</p>
          )}
          <div className="unit-actions">
            <span className="muted">scanned {ctx.scanned.via ?? ""} {ctx.scanned.at.replace("T", " ").slice(0, 19)}</span>
            <button className="mini" onClick={() => void unitStore.clear()}>Clear unit</button>
          </div>
        </>
      )}
    </div>
  );
}
