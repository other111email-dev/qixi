/**
 * What the chat's camera needs to know about the browser (Zhinü D0070, D0144; shared in batch 10, D0234).
 */
import { useEffect, useState } from "react";

export const canOpenCamera = () => typeof navigator !== "undefined" && !!navigator.mediaDevices?.getUserMedia;

/** A phone or tablet: the camera is a big button of its own. */
export const touchScreen = typeof window !== "undefined" && window.matchMedia?.("(pointer: coarse)").matches === true;

/** Why the camera can't open here, in words a person can act on. */
export function cameraBlockedWhy(): string {
  if (typeof window !== "undefined" && !window.isSecureContext)
    return `The browser blocks the camera on ${location.protocol}//${location.host} because it isn't https. On the computer, start Zhinü with ZHINU_LAN=1 and type /phone in its chat for an https link (a QR code), or use adb reverse and http://localhost.`;
  return "This browser has no camera access.";
}

/** Whether this computer has a camera (a phone always counts): the chat shows its Camera button then. */
export function useWebcam(): boolean {
  const [webcam, setWebcam] = useState(touchScreen);
  useEffect(() => {
    if (touchScreen || !navigator.mediaDevices?.enumerateDevices) return;
    navigator.mediaDevices.enumerateDevices().then((d) => setWebcam(d.some((x) => x.kind === "videoinput")), () => undefined);
  }, []);
  return webcam;
}
