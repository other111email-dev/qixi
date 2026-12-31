/** What was in a phone's menu and is rarely wanted (Ben, 2026-12-30: "move those 4 buttons you said to settings"): in Settings, under Display. */
import { useState } from "react";
import { ACCOUNT_WINDOW } from "../account/account-open.ts";
import { GetApp } from "../get-app.tsx";
import { Setting } from "../settings/Settings.tsx";
import { fullScreen, useFullScreen } from "./full-screen.ts";
import { chooseLayout, touchOnly, usePhoneLayout } from "./narrow.ts";
import { phoneDock, usePhoneDock } from "./phone-dock.ts";
import { phoneSide } from "./phone-side.ts";

export function ThisDevice() {
  const phone = usePhoneLayout(), [said, setSaid] = useState<string>();
  useFullScreen();
  usePhoneDock();
  if (!phone) return null;
  // Settings itself is what is seen: the window before it.
  const w = touchOnly() || !phoneSide.popOut ? undefined : phoneDock.last((id) => id !== "settings" && id !== ACCOUNT_WINDOW);
  return (
    <Setting id="this-device" label="This device" scope="browser" hint="Computer layout: the bar at the top and windows side by side, as on a laptop. Its button Phone layout brings this one back.">
      <span className="chat-actions">
        <button type="button" className="chip" onClick={() => chooseLayout("computer")}>Computer layout</button>
        {fullScreen.canTurn() && <button type="button" className="chip" onClick={() => void fullScreen.turn().then(setSaid)}>{fullScreen.onItsSide() ? "Upright" : "On its side"}</button>}
        {w && <button type="button" className="chip" title="Into a separate window, on another monitor say" onClick={() => phoneSide.popOut!(w)}>Pop out {w.title}</button>}
        <GetApp chip />
      </span>
      {said && <p role="status">{said}</p>}
    </Setting>
  );
}
