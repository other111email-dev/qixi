/** The tab that holds a scope (Qixi Q0116): it hears itself what the instrument is, and lets settings through for that alone. */
import type { LabAsk, SessionClient } from "@zhinu/core";
import { afterEach, expect, it, vi } from "vitest";
import { isDso2000 } from "./bench-guard.ts";
import { shareScope, stopSharing } from "./share.ts";
import { usbStandIn } from "./usb-stand-in.ts";
import type { UsbDevice } from "./usb-tmc.ts";

afterEach(() => {
  stopSharing();
  vi.unstubAllGlobals();
});

/** A page with this scope, and a server that asks what it likes and says the asker is the sharer. */
async function tab(model?: string) {
  const s = usbStandIn(model ? { model } : {});
  vi.stubGlobal("navigator", { usb: s.usb, userAgent: "X11; Linux" });
  vi.stubGlobal("window", Object.assign(new EventTarget(), { isSecureContext: true }));
  let hear: ((q: LabAsk) => void) | undefined, n = 0;
  const waits = new Map<number, (a: { text?: string; error?: string }) => void>();
  const client = {
    closed: new Promise(() => undefined),
    on: (e: string, f: (q: LabAsk) => void) => (e === "labAsk" && (hear = f), () => undefined),
    call: async (m: string, p: { ask: number; text?: string; error?: string }) => (m === "lab.shared.start" ? { id: "shared:1", you: "me", model: "DSO2C10" } : m === "lab.shared.answer" ? void waits.get(p.ask)?.(p) : null),
  } as unknown as SessionClient;
  await shareScope(client, s.device as unknown as UsbDevice);
  const ask = (kind: "text" | "write", cmd: string) => new Promise<{ text?: string; error?: string }>((ok) => (waits.set(++n, ok), hear!({ share: "shared:1", ask: n, kind, cmd, timeoutMs: 1000, who: { id: "me", name: "Me" } })));
  return { ask, heard: s.heard as string[] };
}
const SET = ":TIMebase:SCALe 0.001";

it("no setting before the scope has said what it is, then settings", async () => {
  const t = await tab();
  expect((await t.ask("write", SET)).error).toMatch(/didn't say it is a scope/);
  expect(t.heard).not.toContain(SET);
  await t.ask("text", "*IDN?");
  expect((await t.ask("write", SET)).error).toBeUndefined();
  expect(t.heard).toContain(SET);
});

it("none for another instrument, whatever the server says it is", async () => {
  const t = await tab("DHO804");
  expect((await t.ask("text", "*IDN?")).text).toContain("DHO804");
  expect((await t.ask("write", SET)).error).toMatch(/didn't say it is a scope/);
  expect(t.heard).not.toContain(SET);
});

it("which names it takes", () => {
  expect(["undefined, DSO2C10, 1, 2", "Hantek,DSO2D15,1,2"].map(isDso2000)).toEqual([true, true]);
  expect(["RIGOL TECHNOLOGIES,DSO2C10,1,2", "undefined,DSO4254,1,2", "", "DSO2C10"].map(isDso2000)).toEqual([false, false, false, false]);
});
