/**
 * "Is there a newer Qixi?" on About in both apps (batch 43 a3): asks GitHub only when the button is clicked (the server
 * asks, `about.newer`), says what it found and links the release page. Nothing is downloaded or installed from here.
 */
import type { NewerRelease } from "@zhinu/core";
import { useState } from "react";
import type { SettingsClient } from "./sections.tsx";

export function NewerQixi({ client }: { client: SettingsClient }) {
  const [answer, setAnswer] = useState<NewerRelease | { message: string; page?: undefined; state?: undefined }>();
  const [asking, setAsking] = useState(false);
  const ask = () => {
    setAsking(true);
    client.call("about.newer", {}).then(setAnswer, (e: Error) => setAnswer({ message: e.message })).finally(() => setAsking(false));
  };
  return (
    <div className="about-licence about-newer" role="group" aria-label="Is there a newer Qixi?">
      <p>
        <strong>Is there a newer Qixi?</strong>{" "}
        <button type="button" className="mini" disabled={asking} onClick={ask}>{asking ? "Asking GitHub…" : "Check now"}</button>
      </p>
      <p className="muted settings-hint">Asks GitHub for the list of Qixi's releases, only when you click. Nothing is downloaded.</p>
      {answer && (
        <p role="status" data-state={answer.state}>
          {answer.message}
          {answer.page && <>{" "}<a href={answer.page} target="_blank" rel="noopener noreferrer">Open the release page</a></>}
        </p>
      )}
    </div>
  );
}
