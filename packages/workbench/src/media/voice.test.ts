/** Speaking holds the page (Zhinü D0534): a reload would throw away what is being said. */
import { afterEach, expect, it, vi } from "vitest";

afterEach(() => (vi.unstubAllGlobals(), vi.doUnmock("react"), vi.doUnmock("../reconnect.ts")));

it("from the first word until its text is there, and not after", async () => {
  vi.resetModules();
  let busy = 0, said: (r: { text: string }) => void = () => undefined, end = () => {};
  vi.doMock("react", () => ({ useState: (x: unknown) => [x, () => undefined], useRef: (x: unknown) => ({ current: x }), useCallback: (f: unknown) => f, useEffect: (f: () => () => void) => void (end = f()) }));
  vi.doMock("../reconnect.ts", () => ({ pageBusy: () => (busy++, () => void busy--) }));
  vi.stubGlobal("navigator", { mediaDevices: { getUserMedia: async () => ({ getTracks: () => [{ stop() {} }] }) } });
  let size = 4000;
  vi.stubGlobal("MediaRecorder", class {
    mimeType = "audio/webm";
    onstop?: () => void;
    ondataavailable?: (e: { data: Blob }) => void;
    start() {}
    stop() { this.ondataavailable!({ data: new Blob([new Uint8Array(size)]) }); this.onstop!(); }
  });
  const { useVoice } = await import("./voice.ts");
  const v = useVoice({ call: () => new Promise((ok) => (said = ok)) });
  await v.start();
  expect(busy).toBe(1);
  const text = v.stop();
  await new Promise((r) => setTimeout(r, 20));
  expect(busy).toBe(1);
  said({ text: "which screw" });
  expect((await text).text).toBe("which screw");
  expect(busy).toBe(0);
  // A tap, not speech; and a chat closed while it listens.
  size = 10;
  await v.start();
  await v.stop();
  expect(busy).toBe(0);
  await v.start();
  end();
  expect(busy).toBe(0);
});
