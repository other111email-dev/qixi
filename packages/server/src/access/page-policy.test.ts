/** Who may be framed in Qixi's pages (Q0260): in the Android app a frame of another site could ask for what was shared. */
import { expect, it } from "vitest";
import { pagesPolicy } from "./page.ts";

it("no other site in a frame, but for the desktop app, whose browser tile isn't one", () => {
  for (const ua of [undefined, "Mozilla/5.0 (Linux; Android 14) Chrome/130 QixiApp/3"]) expect(pagesPolicy(ua)).toContain("frame-src 'self'");
  expect(pagesPolicy("Mozilla/5.0 (X11; Linux) Chrome/130 Electron/33.0.0")).not.toContain("frame-src");
});
