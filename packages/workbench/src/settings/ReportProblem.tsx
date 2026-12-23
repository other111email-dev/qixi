/**
 * "Report a problem" on About in both apps (batch 43 a4): shows all the text first (version, system, the last error with
 * paths and names taken out), lets the person change the error, and links GitHub's bug form with it filled in. The
 * person sends it there; nothing is sent from here.
 */
import { BUG_FORM, bugFormUrl, type ProblemReport } from "@zhinu/core";
import { useCallback, useEffect, useState } from "react";
import type { SettingsApp, SettingsClient } from "./sections.tsx";
import { agoWords, lastError, reportAsk, windowWords } from "./problem.ts";

export function ReportProblem({ app, client }: { app: SettingsApp; client: SettingsClient }) {
  const [report, setReport] = useState<ProblemReport & { ago?: string }>();
  const [error, setError] = useState("");
  const [failed, setFailed] = useState<string>();
  const open = useCallback(() => {
    const last = lastError();
    client.call("about.report", last ? { error: { text: last.text, ...(last.during ? { during: last.during } : {}) } } : {}).then(
      (r) => {
        setFailed(undefined);
        setError(r.error);
        setReport({ ...r, system: `${r.system}, ${windowWords(navigator.userAgent)}`, ...(last ? { ago: agoWords(Date.now() - last.at) } : {}) });
      },
      (e: Error) => setFailed(e.message),
    );
  }, [client]);
  useEffect(() => {
    const take = () => { if (reportAsk.take()) open(); };
    take();
    return reportAsk.subscribe(take);
  }, [open]);
  const form = report && bugFormUrl({ repo: report.repo, app, system: report.system, version: report.version, error });
  return (
    <div className="about-licence about-report" role="group" aria-label="Report a problem">
      <p>
        <strong>Something wrong?</strong>{" "}
        {report
          ? <button type="button" className="mini" onClick={() => setReport(undefined)}>Close</button>
          : <button type="button" className="mini" onClick={open}>Report a problem</button>}
      </p>
      {failed && !report && <p role="alert">Couldn't prepare the report: {failed}</p>}
      {report && form && (
        <>
          <p className="muted settings-hint">
            This is what goes into GitHub's bug form when you open it. Paths and the names Qixi knows are taken out of the error; read it, and take out anything else that is private.
          </p>
          <dl>
            <dt>Where</dt><dd>{BUG_FORM.app[app]}</dd>
            <dt>Qixi version</dt><dd>{report.version}</dd>
            <dt>System</dt><dd>{report.system}</dd>
            <dt><label htmlFor="about-report-error">Last error</label></dt>
            <dd>
              {report.ago && <span className="muted">{report.ago}. Not about your problem? Empty the box.</span>}
              <textarea id="about-report-error" rows={6} spellCheck={false} value={error} placeholder="No error since this page was opened" onChange={(e) => setError(e.target.value)} />
            </dd>
          </dl>
          {form.cut && <p role="status">The error is too long for the form's address: only its first part goes in. You can paste the rest there.</p>}
          <p>
            <a href={form.url} target="_blank" rel="noopener noreferrer">Open GitHub's bug form with this</a>
            <span className="muted"> There you write what you did and what happened, and send it. It needs a GitHub account, and reports are public.</span>
          </p>
        </>
      )}
    </div>
  );
}
