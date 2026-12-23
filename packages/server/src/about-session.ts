/**
 * About's buttons in the session (batch 43), the same for Zhinü and Niulang:
 *
 *   about.newer   "Is there a newer Qixi?": asks GitHub for the list of releases, only on a person's click (a3)
 *   about.report  "Report a problem": the version, the system and the page's last error, cleaned of paths and names,
 *                 for the page to show; sends and stores nothing (a4). The server cleans it, because it knows the names.
 *
 * The server asks GitHub, not the page, so a page can't be made to reach other addresses and a test can point it at a local
 * stand-in ($QIXI_GITHUB_API).
 */
import { readFileSync } from "node:fs";
import { arch, homedir, hostname, platform, release, userInfo, version as osVersion } from "node:os";
import { basename } from "node:path";
import { type Actor, askNewerRelease, cleanErrorText, type FetchLike, type KnownNames, type Methods } from "@zhinu/core";
import { qixiAbout, SOURCE_REPO } from "./about.ts";

/** How long the button waits for GitHub before it says it couldn't reach it (Setup's button waits as long). */
const NEWER_WAIT_MS = 15_000;

export const QIXI_REPO = `https://github.com/${SOURCE_REPO.owner}/${SOURCE_REPO.name}`;

/** The system in words, e.g. "Linux (Ubuntu 22.04.5 LTS), x64". */
export function systemWords(): string {
  const os = platform();
  if (os === "win32") return `${osVersion()} (${release()}), ${arch()}`;
  if (os === "darwin") return `Mac (Darwin ${release()}), ${arch() === "arm64" ? "Apple Silicon" : "Intel"}`;
  let name = "";
  try {
    name = /^PRETTY_NAME="?([^"\n]*)/m.exec(readFileSync("/etc/os-release", "utf8"))?.[1] ?? "";
  } catch {
    /* no such file: the kernel's version says something */
  }
  return `${os === "linux" ? "Linux" : os} (${name || release()}), ${arch()}`;
}

/** This computer's own names: the machine's, the account's and its folder's (Windows shortens or changes that one). */
function computerNames(): string[] {
  const names = [hostname(), basename(homedir())];
  try {
    names.push(userInfo().username);
  } catch {
    /* an account without an entry has no name */
  }
  return names;
}

type AboutMethod = "about.newer" | "about.report";
export type AboutHandlers<C extends { actor: Actor } = { actor: Actor }> = { [M in AboutMethod]: (p: Methods[M]["params"], client: C) => Promise<Methods[M]["result"]> };

/**
 * `names`: what the session knows by name for this connection (cells, projects, nets, people), to take out of a report.
 * `owner`: is this connection the owner's? Only then this computer's own names count too. For anyone else a cleaned word
 * would confirm a guess (the server's account name, say), so their report is cleaned of what they may see anyway.
 * `version` and `fetch`: this copy's version and Node's fetch, unless a test gives its own.
 */
export function aboutHandlers<C extends { actor: Actor }>(o: { names: (client: C) => KnownNames; owner: (client: C) => boolean; version?: () => string | null; fetch?: FetchLike }): AboutHandlers<C> {
  const version = o.version ?? (() => qixiAbout().version);
  return {
    "about.newer": async (_p, client) => {
      if (client.actor.kind !== "human") throw new Error("Only a person's click asks GitHub whether there is a newer Qixi: the button is in Settings → About");
      const api = process.env.QIXI_GITHUB_API;
      return askNewerRelease({ current: version(), repo: QIXI_REPO, fetch: o.fetch ?? ((url, init) => fetch(url, init)), signal: AbortSignal.timeout(NEWER_WAIT_MS), ...(api ? { api } : {}) });
    },
    "about.report": async ({ error }, client) => {
      if (client.actor.kind !== "human") throw new Error("Only a person reports a problem: the button is in Settings → About");
      const v = version();
      let text = "";
      if (error && typeof error.text === "string" && error.text.trim()) {
        const names = o.names(client);
        text = cleanErrorText(error.text, { ...names, people: [...names.people, ...(o.owner(client) ? computerNames() : [])] });
        // The method that failed, when it looks like one of Qixi's.
        if (typeof error.during === "string" && /^[a-z][a-zA-Z0-9]*(\.[a-zA-Z0-9]+)+$/.test(error.during)) text = `${error.during}: ${text}`;
      }
      return { version: v ?? "from source, no release version", system: systemWords(), error: text, repo: QIXI_REPO };
    },
  };
}
