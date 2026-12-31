import { describe, expect, it } from "vitest";
import { cameraUnit, scanKind, unitCodeOf } from "./chat-scan.ts";

describe("a unit code typed or scanned into the chat (batch 23 item 2, D0444)", () => {
  it("knows codes from messages", () => {
    expect(scanKind("SN=U-2002;PN=AMP-2;REV=A;STEP=FCT")).toBe("structured");
    expect(scanKind('{"sn":"U-7","rev":"C"}')).toBe("structured");
    expect(scanKind("TRV-1001")).toBe("code");
    expect(scanKind("SB-0002")).toBe("code");
    expect(scanKind("what is R1?")).toBeUndefined();
    expect(scanKind("hello")).toBeUndefined();
    expect(scanKind("/check")).toBeUndefined();
    expect(scanKind("Goal: faster\nPlan: later")).toBeUndefined();
    expect(scanKind("R1")).toBeUndefined();
  });
  it("a scanner's burst or a traveler's data sets the unit with no lookup and no model", async () => {
    expect(await unitCodeOf("TRV-1001", { scanned: true }, { modelReady: true })).toBe("TRV-1001");
    expect(await unitCodeOf("SN=U-7;REV=C", { scanned: false }, { modelReady: true })).toBe("SN=U-7;REV=C");
  });
  it("typed by hand: a serial the units add-on knows, else the model's (or, with none, a scan)", async () => {
    const lookup = async (t: string) => (t === "0003" ? "SB-0003" : undefined);
    expect(await unitCodeOf("0003", { scanned: false }, { modelReady: true, lookup })).toBe("SB-0003");
    expect(await unitCodeOf("SB-0077", { scanned: false }, { modelReady: true, lookup })).toBeUndefined();
    expect(await unitCodeOf("SB-0077", { scanned: false }, { modelReady: false, lookup })).toBe("SB-0077");
    expect(await unitCodeOf("what is R1?", { scanned: false }, { modelReady: false })).toBeUndefined();
    expect(await unitCodeOf("U-1", { scanned: false }, { modelReady: true, lookup: async () => { throw new Error("down"); } })).toBeUndefined();
  });

  it("of what the camera read, a traveler's data or a known serial is a unit's; a part number, a barcode, a link or words aren't (Qixi Q0390)", async () => {
    const known = async (t: string) => (t === "SN-00417" ? t : undefined);
    for (const t of ["SN-00417", "SN=U-2002;PN=AMP-2", '{"sn":"U-7","rev":"C"}']) expect(await cameraUnit(t, known), t).toBe(t);
    for (const t of ["LM358N", "C0805C104K5RACTU", "4006381333931", "https://example.com/manual?p=7", "mailto:x@y.z?n=1", "hello there", "WIFI"]) expect(await cameraUnit(t, known), t).toBeUndefined();
    expect(await cameraUnit("SN-00417")).toBeUndefined();
    expect(await cameraUnit("SN-00417", async () => Promise.reject(new Error("not allowed")))).toBeUndefined();
  });
});
