/**
 * Settings → Python (Zhinü D0503, batch 30 e9): which Python runs computed
 * traces, how agents' scripts are contained, and Pyodide (the backup). Ben,
 * 2026-12-08: "default to just running your python if detect it"; "have agent
 * tell them you're going to need to install this, and ask for permission to
 * install". Downloads happen only from the buttons here (a person's click).
 */
import type { PythonPrefs, PythonStatus } from "@zhinu/core";
import { Setting } from "@qixi/workbench";
import { useEffect, useState } from "react";
import { useZhinu } from "./context.tsx";

const CONTAINED: Record<PythonStatus["native"]["contained"], string> = {
  bubblewrap: "contained by bubblewrap (no network; the home folder and /run hidden; nothing written)",
  unshare: "only kept off the network here (no bubblewrap): agents' scripts run in Pyodide unless you allow it below",
  "sandbox-exec": "contained by macOS sandbox-exec (no network; nothing written)",
  none: "can't be contained on this computer: agents' scripts run in Pyodide unless you allow it below",
};

const RUNS = { native: "your Python", pyodide: "Pyodide", none: "nothing yet" };

export function PythonSettings({ toast }: { toast(text: string): void }) {
  const z = useZhinu();
  const client = z.src.client;
  const prefs: PythonPrefs = z.prefs.python ?? {};
  const [st, setSt] = useState<PythonStatus>();
  const [busy, setBusy] = useState<"" | "fetch" | "install" | "check">("");
  const [path, setPath] = useState(prefs.path ?? "");
  const load = (fresh = false) => client?.call("python.status", { fresh }).then(setSt, (e: Error) => toast(e.message));
  useEffect(() => {
    void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [client, prefs.path, prefs.engine, prefs.allowUncontained]);
  useEffect(() => setPath(prefs.path ?? ""), [prefs.path]);
  if (!client) return <p className="muted">Settings → Python needs the session server.</p>;
  const set = (patch: PythonPrefs) => z.setPrefs({ python: { ...prefs, ...patch } });
  const act = (what: "fetch" | "install") => {
    setBusy(what);
    const p = what === "fetch" ? client.call("python.fetchPyodide", {}) : client.call("python.install", {});
    p.then((r) => toast(r.message), (e: Error) => toast(e.message)).finally(() => {
      setBusy("");
      void load(true);
    });
  };
  const n = st?.native;
  const missing = n?.found ? ["numpy", "scipy"].filter((m) => !(n as Record<string, unknown>)[m]) : [];
  return (
    <div className="python-settings">
      <p className="muted">Computed traces in the Plot window are short Python scripts (numpy and scipy). They run in your own Python when there is one, contained, and in Pyodide (Python in the browser's engine) otherwise. A plot without computed traces never starts Python.</p>
      <section aria-label="Python found">
        {!st ? (
          <p className="muted">Looking for Python…</p>
        ) : (
          <ul className="python-status">
            <li data-python="native">
              <strong>Your Python:</strong>{" "}
              {n?.found ? <>{n.path} {n.version} · numpy {n.numpy ?? <em>missing</em>} · scipy {n.scipy ?? <em>missing</em>} · {CONTAINED[n.contained]}</> : <>{n?.why ?? "not found"}</>}
              {n?.venv && <span className="muted"> (Qixi's own environment: {n.venv})</span>}
            </li>
            <li data-python="pyodide">
              <strong>Pyodide (the backup):</strong> {st.pyodide.available ? `${st.pyodide.version ?? ""} · ${st.pyodide.fetched ? `numpy and scipy downloaded (${st.pyodide.cache}); works offline` : "numpy and scipy not downloaded yet"}${st.pyodide.memoryCap ? "" : " · no memory cap on this computer (no systemd user scope): only WebAssembly's own 4 GB limit"}` : "not in this app"}
            </li>
            <li data-python="runs">
              <strong>Runs:</strong> your scripts in {RUNS[st.runs.person]}; agents' scripts in {RUNS[st.runs.agent]}{st.warm.length ? ` · warm now: ${st.warm.join(", ")}` : ""}
            </li>
          </ul>
        )}
        <div className="settings-control">
          <button type="button" className="mini" disabled={!!busy} onClick={() => { setBusy("check"); void Promise.resolve(load(true)).finally(() => setBusy("")); }}>Check again</button>
          {st?.pyodide.available && !st.pyodide.fetched && (
            <button type="button" className="mini" disabled={!!busy} title={`Downloads Pyodide's numpy and scipy once (about ${st.pyodide.downloadMb} MB) into ${st.pyodide.cache}; offline after that`} onClick={() => act("fetch")}>
              {busy === "fetch" ? "Downloading…" : `Download Pyodide's numpy and scipy (about ${st.pyodide.downloadMb} MB)`}
            </button>
          )}
          {n?.found && missing.length > 0 && (
            <button type="button" className="mini" disabled={!!busy} title="Makes Qixi's own Python environment from your Python (in Zhinü's config folder) and installs with pip, a download; your system Python isn't changed" onClick={() => act("install")}>
              {busy === "install" ? "Installing…" : `Install ${missing.join(" and ")}`}
            </button>
          )}
        </div>
      </section>
      <Setting id="python-path" label="Python program" scope="person" hint="Empty: Qixi's own environment if you installed one here, else python3 on the path.">
        <input className="field-input" value={path} placeholder="python3 on the path" aria-label="Python program" onChange={(e) => setPath(e.target.value)} onBlur={() => path !== (prefs.path ?? "") && set({ path })} onKeyDown={(e) => e.key === "Enter" && set({ path })} />
      </Setting>
      <Setting id="python-engine" label="Run computed traces in" scope="person">
        <select value={prefs.engine ?? "auto"} aria-label="Run computed traces in" onChange={(e) => set({ engine: e.target.value as PythonPrefs["engine"] })}>
          <option value="auto">your Python, Pyodide as the backup</option>
          <option value="native">your Python only</option>
          <option value="pyodide">Pyodide only</option>
        </select>
      </Setting>
      <Setting id="python-uncontained" label="Agents' scripts where your Python can't be contained" scope="person" hint={st && (st.native.contained === "bubblewrap" || st.native.contained === "sandbox-exec") ? `Not needed here: your Python is contained by ${st.native.contained}.` : "This computer can't contain your Python (no bubblewrap or sandbox-exec), so agents' scripts, and the computed traces stored in plots, run in Pyodide. Allowing this lets them read your files."}>
        <label>
          <input type="checkbox" checked={!!prefs.allowUncontained} onChange={(e) => set({ allowUncontained: e.target.checked })} /> run them in my Python anyway
        </label>
      </Setting>
      <Setting id="python-limits" label="Limits per script" scope="person" hint="A script over its time is stopped; over its memory, it fails with a memory error.">
        <label>
          <input className="field-input help-num" type="number" min={1} max={600} value={prefs.timeoutS ?? 20} aria-label="Time limit, seconds" onChange={(e) => {
            const v = Math.floor(Number(e.target.value));
            if (v >= 1 && v <= 600) set({ timeoutS: v });
          }} /> seconds
        </label>{" "}
        <label>
          <input className="field-input help-num" type="number" min={256} max={16384} step={256} value={prefs.memoryMb ?? 1536} aria-label="Memory cap, MB" onChange={(e) => {
            const v = Math.floor(Number(e.target.value));
            if (v >= 256 && v <= 16384) set({ memoryMb: v });
          }} /> MB
        </label>
      </Setting>
    </div>
  );
}
