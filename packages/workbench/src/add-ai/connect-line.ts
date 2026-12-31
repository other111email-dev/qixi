/**
 * What a person copies in Qixi to connect the Codex or Claude Code on their computer, and the words around it (Q0270, Q0330). All of it is here,
 * so that another line takes its place without a change to the window.
 */
import { type ConnectAi, pairingLine, setupLine } from "@zhinu/core";

export interface ConnectLines {
  /** For a terminal: gets the program, checks it and starts it. Undefined: this Qixi has none to hand out, or its address isn't plain. */
  line: string | undefined;
  /** For Qixi Connect, on a computer that has it. */
  have: string;
}

/** `qixi`: this Qixi's address, without a slash at the end. `code`: works once, for 15 minutes. `setup`: the program's SHA-256, as the server says. */
export const connectStep = (qixi: string, code: string, setup: string | undefined): ConnectLines => ({ line: setup && setupLine(qixi, code, setup), have: pairingLine(qixi, code) });

/** What the terminal asks (apps/connect/src/main.ts), so that nobody is surprised there. Claude Code is looked for only once it is connected (Q0470). */
export const terminalAsks = (host: string, person: string, ai: ConnectAi = "codex"): string => `${ai === "claude" ? "Codex: not found…" : "Codex: ready"}
Connect to ${host} as ${person}?
(yes/no) yes${ai === "claude" ? "\nClaude Code: ready" : ""}
Start by itself from now on, when
you sign in to this computer?
(yes/no) yes`;
