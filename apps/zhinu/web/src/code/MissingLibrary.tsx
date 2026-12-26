/**
 * Under a build's message that a library is missing (D0540): look it up in Arduino's list, see what it is, and add it to
 * the person's own Arduino folder. Nothing is fetched until a button is pressed. Shown only then: there is no library window.
 */
import { useEffect, useState } from "react";
import { type ArduinoFound, type ArduinoLibraryRow, type ArduinoRelease, type CodeProblem, missingLibrary, type SessionClient } from "@zhinu/core";

const size = (n: number) => (n < 1e6 ? `${Math.max(1, Math.round(n / 1e3))} KB` : `${(n / 1e6).toFixed(1)} MB`);
const about = (r: ArduinoRelease) => `${r.name} ${r.version}, ${r.author ? `by ${r.author}` : "author not said"}, ${r.license ? `licence ${r.license}` : "licence not said in the list"}, ${size(r.bytes)}`;

export function MissingLibrary({ client, problems, onBuild }: { client: SessionClient; problems: readonly CodeProblem[]; onBuild(): void }) {
  const text = problems.map((p) => p.text).find((t) => missingLibrary(t));
  const missing = text === undefined ? undefined : missingLibrary(text)!;
  const [found, setFound] = useState<ArduinoFound>();
  const [busy, setBusy] = useState<string>();
  const [said, setSaid] = useState<{ text: string; bad?: boolean }>();
  useEffect(() => (setFound(undefined), setSaid(undefined)), [text]);
  if (!missing) return null;

  const act = async (what: string, f: () => Promise<void>) => {
    setBusy(what);
    setSaid(undefined);
    try {
      await f();
    } catch (e) {
      setSaid({ text: (e as Error).message, bad: true });
    } finally {
      setBusy(undefined);
    }
  };
  const look = async () => {
    // A library that says by name what it needs gives a sure answer; else by the header, which is a guess.
    for (const name of missing.needs) {
      const r = await client.call("arduino.find", { name });
      if (!r.list || r.rows.some((x) => x.have === undefined)) return setFound(r);
    }
    setFound(await client.call("arduino.find", { header: missing.header }));
  };
  const getList = () => act("Getting Arduino's list…", async () => {
    await client.call("arduino.getList", {});
    await look();
  });
  const add = (r: ArduinoLibraryRow) => act(`Adding ${r.name}…`, async () => {
    const got = await client.call("arduino.add", { name: r.name, version: r.version });
    setFound(undefined);
    setSaid({ text: `Added ${got.added.map((x) => `${x.name} ${x.version}`).join(", ")} to ${got.into}.` });
  });

  return (
    <div className="code-missing" data-testid="missing-library">
      {!found && !said && <button className="mini" disabled={!!busy} onClick={() => void act("Looking…", look)}>Look up {missing.header}</button>}
      {busy && <p className="muted" role="status">{busy}</p>}
      {said && <p className={said.bad ? "bad" : "good"} role={said.bad ? "alert" : "status"}>{said.text}{!said.bad && <> <button className="mini" onClick={onBuild}>Build again</button></>}</p>}
      {found && !found.list && <p>Arduino's list of libraries isn't on this computer yet. <button className="mini" disabled={!!busy} onClick={() => void getList()}>Get the list</button> <span className="muted">from {found.from}, about 6 MB</span></p>}
      {found?.list && <>
        {found.rows.length === 0 && <p>No library in Arduino's list looks like {missing.header}.</p>}
        {found.rows.length > 0 && <ul className="code-problems">
          {found.rows.slice(0, 6).map((r) => (
            <li key={r.name}>
              <b>{r.name}</b> {r.have === undefined ? <button className="mini" disabled={!!busy} onClick={() => void add(r)} aria-label={`Add ${r.name}`}>Add</button> : <span className="muted">in your Arduino folder already ({r.have})</span>}
              <div>{r.text}</div>
              <div className="muted">{about(r)}</div>
              {r.needs.length > 0 && <div className="muted">Comes with what it needs: {r.needs.map(about).join("; ")}</div>}
              {r.unknown.length > 0 && <div className="warn">Needs {r.unknown.join(", ")}, not in the list</div>}
            </li>
          ))}
        </ul>}
        <p className="muted">
          Add downloads it from {found.from} into {found.into}, where the Arduino IDE finds it too. The list here is from {found.list.at.slice(0, 10)}. <button className="link" disabled={!!busy} onClick={() => void getList()}>Get the newest list</button> (about 6 MB)
        </p>
      </>}
    </div>
  );
}
