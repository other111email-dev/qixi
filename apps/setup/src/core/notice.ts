/**
 * "Use at your own risk", shown once before installing (Qixi Q0590), and again only when its text is another one: an upgrade with the same words
 * goes straight on. A notice, not a condition: the AGPL lets anybody run Qixi without accepting it (section 9), so nothing here is agreed to, and
 * an install that doesn't come by the window isn't held up. The words are the server's (@qixi/words), as they are for somebody alone on their own computer.
 */
import words from "@qixi/words/rules.json" with { type: "json" };
import { readJson, sha256, writeAtomic } from "./files.ts";
import { pathFor, type SetupEnv, setupStateDir } from "./platform.ts";

export interface Notice {
  title: string;
  /** **x** is bold. */
  list: string[];
  why: string;
  /** That it is a notice, and where the licence says the same. */
  licence: string;
  link: string;
  /** This text, as a number: what was seen is kept by it. */
  id: string;
}

export function notice(): Notice {
  const risk = words.parts.find((p) => p.id === "risk")!;
  const n = { title: risk.title, list: risk.list!.map((l) => ("own" in l && l.own) || l.text), why: risk.why, licence: words.notice, link: "https://www.gnu.org/licenses/agpl-3.0.html" };
  return { ...n, id: sha256(JSON.stringify(n)).slice(0, 16) };
}

const file = (e: SetupEnv) => pathFor(e).join(setupStateDir(e), "notice.json");

/** What the Install page shows first; none once these words were seen here. */
export const noticeToShow = (e: SetupEnv): Notice | undefined => {
  const n = notice();
  return readJson<{ id?: string } | null>(file(e))?.id === n.id ? undefined : n;
};
export const noticeSeen = (e: SetupEnv, now = new Date()): void => writeAtomic(file(e), `${JSON.stringify({ id: notice().id, at: now.toISOString() })}\n`);
