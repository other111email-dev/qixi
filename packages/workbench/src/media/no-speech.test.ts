/** What 🎤 says where Qixi writes no speech down (Q0240): by device and by who asks, and never over a real error. */
import type { VoiceStatus } from "@zhinu/core";
import { expect, it } from "vitest";
import { dictationDevice, noSpeech, noSpeechButton, noSpeechWords } from "./no-speech.ts";

const UA = {
  android: "Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Mobile Safari/537.36",
  ipad: "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Safari/605.1.15",
  windows: "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Safari/537.36",
  linux: "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Safari/537.36",
};

it("knows the device: a phone or tablet with a mouse is one still, and an iPad that says it is a Mac", () => {
  const of = (userAgent: string, fingers = false, touchPoints = 0) => dictationDevice({ userAgent, fingers, touchPoints });
  expect(of(UA.android, true, 5)).toBe("touch");
  expect(of(UA.android, false, 5)).toBe("touch");
  expect(of(UA.ipad, false, 5)).toBe("touch");
  expect(of(UA.ipad)).toBe("mac");
  expect(of(UA.windows, false, 10)).toBe("windows"); // a laptop with a touch screen
  expect(of(UA.windows, true, 10)).toBe("touch");
  expect(of(UA.linux)).toBe("other");
});

it("says what is true on that device, and where to turn speech on only to who can", () => {
  expect(noSpeechWords("touch", false)).toEqual(["Tap the microphone on your keyboard and speak."]);
  expect(noSpeechWords("windows", false).join(" ")).toBe("Speech isn't set up for you on this Qixi. Your computer's own dictation works in this box: press Windows key + H.");
  expect(noSpeechWords("mac", false)[1]).toMatch(/microphone key/);
  expect(noSpeechWords("other", false)).toHaveLength(1);
  for (const d of ["touch", "windows", "mac", "other"] as const) {
    expect(noSpeechWords(d, true).at(-1)).toBe("To turn speech on in Qixi: Settings, Chat and models, Voice.");
    expect(noSpeechWords(d, false).join(" ")).not.toMatch(/Settings/);
    expect([...noSpeechWords(d, true), ...Object.values(noSpeechButton(d))].join(" ")).not.toMatch(/Whisper|json/);
  }
});

it("only where nobody set speech up: a chosen engine that fails or lacks its key tells its error", () => {
  const v = (o: object) => ({ available: false, local: { configured: false, available: false }, ...o }) as VoiceStatus;
  expect(noSpeech(v({ engine: "off" }))).toBe(true);
  expect(noSpeech(v({ engine: "local" }))).toBe(true);
  expect(noSpeech(v({ engine: "local", local: { configured: true, available: false, error: "x" } }))).toBe(false);
  expect(noSpeech(v({ engine: "cloud" }))).toBe(false);
  expect(noSpeech(v({ engine: "local", available: true, local: { configured: true, available: true } }))).toBe(false);
});
