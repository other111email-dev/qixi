/**
 * One line under the bar when the native engine is there but can't be used (batch 44 E, Niulang 0239): what is wrong
 * and what to do. Said once: after OK it stays away in this browser until the engine has worked again or something else
 * is wrong with it. Only for who can do something about it (an owner; everyone where nobody signs in).
 */
import { useEffect, useState } from "react";
import type { EngineProblem } from "@niulang/core";
import type { NiulangClient } from "./session.ts";

const KEY = "niulang.engineNote";
// A browser that keeps nothing (private windows may throw) shows it again next time.
const seen = (): string | null => { try { return localStorage.getItem(KEY); } catch { return null; } };
const keep = (kind: string | undefined) => { try { if (kind) localStorage.setItem(KEY, kind); else localStorage.removeItem(KEY); } catch { /* see above */ } };

/** `a \`command\` in words` with the command as code. */
const withCode = (text: string) => text.split("`").map((t, i) => (i % 2 ? <code key={i}>{t}</code> : t));

export function EngineNote({ client }: { client: NiulangClient }) {
  const [problem, setProblem] = useState<EngineProblem>();
  useEffect(() => {
    if ((client.hello.access?.level ?? "owner") !== "owner") return;
    let live = true;
    client.call("niulang.engine.get", {}).then(({ problem: p }) => {
      if (!live) return;
      if (!p) keep(undefined);
      else if (seen() !== p.kind) setProblem(p);
    }, () => undefined); // an older server without it: nothing to say
    return () => { live = false; };
  }, [client]);
  if (!problem) return null;
  return (
    <div className="caution-note" role="status" data-testid="engine-note">
      <span>{problem.text} {withCode(problem.fix)}</span>
      <button type="button" className="mini" onClick={() => { keep(problem.kind); setProblem(undefined); }}>OK</button>
    </div>
  );
}
