/**
 * What 🎤 says where Qixi itself can't write down speech (Qixi Q0240): the device's own dictation writes in the message
 * box as in any other. Only what is true on that device is said, in words for somebody who never heard of Whisper.
 */
import type { VoiceStatus } from "@zhinu/core";

/** Nobody set speech up, or it is off. An engine that was chosen and fails, or lacks its key, is no such case: its error is told. */
export const noSpeech = (v: VoiceStatus): boolean => !v.available && (v.engine === "off" || (v.engine === "local" && !v.local.configured));

export type DictationDevice = "touch" | "windows" | "mac" | "other";

/** `fingers`: no mouse or touchpad (`touchOnly`). An iPad says it is a Mac, one that has touch points; no Mac has any. */
export function dictationDevice(d: { fingers: boolean; userAgent: string; touchPoints: number }): DictationDevice {
  const mac = /Macintosh/.test(d.userAgent);
  if (d.fingers || /Android|iPhone|iPad/.test(d.userAgent) || (mac && d.touchPoints > 1)) return "touch";
  return /Windows NT/.test(d.userAgent) ? "windows" : mac ? "mac" : "other";
}

/** The sentences by the message box. `admin`: may turn speech on, so is told where; the others can't, and aren't. */
export function noSpeechWords(device: DictationDevice, admin: boolean): string[] {
  const own = "Your computer's own dictation works in this box:";
  return [
    ...(device === "touch" ? ["Tap the microphone on your keyboard and speak."] : [admin ? "Speech isn't set up on this Qixi." : "Speech isn't set up for you on this Qixi."]),
    ...(device === "windows" ? [`${own} press Windows key + H.`] : device === "mac" ? [`${own} press the microphone key, or choose Edit, Start Dictation.`] : []),
    ...(admin ? ["To turn speech on in Qixi: Settings, Chat and models, Voice."] : []),
  ];
}

/** The button's name and what it says when pointed at. */
export function noSpeechButton(device: DictationDevice): { label: string; title: string } {
  if (device === "touch") return { label: "Speak with your keyboard's microphone", title: "Opens the keyboard: tap the microphone on it and speak" };
  // Without the word "message": that is the box's own name ("Message"), and two of it can't be told apart by name.
  if (device === "other") return { label: "Type instead (speech isn't set up)", title: "Speech isn't set up. Puts the cursor in the message box" };
  return { label: "Speak with your computer's dictation", title: "Puts the cursor in the message box, for your computer's own dictation" };
}
