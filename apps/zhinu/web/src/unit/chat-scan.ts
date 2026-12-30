/**
 * A unit code typed or scanned into the chat sets the unit on the bench (batch 23 item 2, D0444). The "Scan unit"
 * button went: Ben, 2026-12-02: "barcode scanner from my experience the usb ones are just like keyboard, so they can
 * either type by hand or scan into chat and enter". Plain code, no model needed (hard rule 1); a photo of a label
 * goes through + (its codes are read by plain code, chat-host.ts `onCodes`).
 *
 * A message is a unit code when:
 *  - it is a traveler's data (JSON or key=value pairs naming a serial, D0070's `parseScan`): always;
 *  - it is one code-like word (letters, digits, - _ . : / # +, with a digit) and
 *    - it came in as fast as a scanner types (the chat box times the keys), or
 *    - the units add-on knows it (`units.scan`, read-only: the workspace's serials and serial pattern), or
 *    - no model is chosen (nothing else could answer it).
 * Otherwise it is an ordinary message (with a model, the agent has `unit_scan` for what plain code didn't match).
 */
import { parseScan } from "@zhinu/core";

export type ScanKind = "structured" | "code";

/** What kind of unit code a message could be, if any. */
export function scanKind(text: string): ScanKind | undefined {
  const t = text.trim();
  if (!t || t.length > 4000 || t.startsWith("/")) return undefined;
  if (/^[{]/.test(t) || /[=:]/.test(t)) {
    const p = parseScan(t);
    if (p.structured && p.id !== t) return "structured";
  }
  if (t.length >= 3 && t.length <= 64 && /\d/.test(t) && /^[A-Za-z0-9][\w.:/#+-]*$/.test(t)) return "code";
  return undefined;
}

/** Of a code that the camera read (Qixi Q0390): whether it is a unit's. A link on a poster isn't, a traveler's link with a serial in it is. */
export const isUnitCode = (text: string): boolean => { const k = scanKind(text); return k === "structured" || (k === "code" && !/^[a-z][a-z+.-]*:/i.test(text.trim())); };

/** The text to scan for this message, or undefined when it's an ordinary message. */
export async function unitCodeOf(text: string, how: { scanned: boolean }, o: { modelReady: boolean; lookup?: ((raw: string) => Promise<string | undefined>) | undefined }): Promise<string | undefined> {
  const t = text.trim();
  const kind = scanKind(t);
  if (!kind) return undefined;
  if (kind === "structured" || how.scanned) return t;
  const serial = o.lookup ? await o.lookup(t).catch(() => undefined) : undefined;
  if (serial) return serial;
  return o.modelReady ? undefined : t;
}
