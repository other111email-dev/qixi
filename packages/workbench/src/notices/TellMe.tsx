/** The button beside an answer that is being made (Q0260). */
import { useState } from "react";
import { turnOn, useNotices } from "./notices.ts";

const LATER = "qixi.notices-later";
const later = () => {
  try {
    return localStorage.getItem(LATER) === "1";
  } catch {
    return false;
  }
};
/** While an answer is being made: the moment one wants to put the phone away. Said no once, it doesn't come again. */
export function TellMe() {
  const n = useNotices(), [no, setNo] = useState(later);
  if (no || n.blocked || !n.mine || n.mine.here || (n.way !== "web" && n.way !== "app")) return null;
  const never = () => {
    try {
      localStorage.setItem(LATER, "1");
    } catch { /* then it asks again */ }
    setNo(true);
  };
  return (
    <span className="chat-actions">
      <button type="button" className="mini" disabled={n.busy} title="A notification on this device. More in Settings, Notifications" onClick={() => void turnOn()}>Tell me when it's ready</button>
      <button type="button" className="mini" onClick={never}>No, thanks</button>
    </span>
  );
}
