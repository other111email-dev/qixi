/** The QR code of a one-time sign-in link (batch 50 item 10): made in the page, so the link goes nowhere else. */
import { qrSvg } from "@zhinu/core";

/** Pixels of one module. A link of a server's length makes a code of about 250 pixels, which a phone reads off a screen. */
export const MODULE_PX = 5;

/** An address only this computer reaches: another device that scanned it would look for Qixi on itself. */
export const onlyHere = (url: string): boolean => /^(localhost|.+\.localhost|127\.[\d.]+|\[::1\])$/.test(new URL(url).hostname);

/** The code as an SVG; nothing for an address too long for one. Its own label holds the link, which is a secret: left out. */
export function signInSvg(url: string): string | undefined {
  try {
    return qrSvg(url, MODULE_PX).replace(/ role="img" aria-label="[^"]*"/, "");
  } catch {
    return undefined;
  }
}
