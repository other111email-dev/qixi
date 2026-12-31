/**
 * What a person copies in Qixi to connect the Codex or Claude Code on their computer, and the words around it (Q0270, Q0330). All of it is here,
 * so that another line takes its place without a change to the window.
 */
import { type ConnectAi, pairingLine, setupLine } from "@zhinu/core";
import { CONNECT_RUNS_ON, type System } from "./ways.ts";

export interface ConnectLines {
  /** For a terminal: gets the program, checks it and starts it. Undefined: this Qixi has none to hand out, or its address isn't plain. */
  line: string | undefined;
  /** For Qixi Connect, on a computer that has it. */
  have: string;
}

/** The computer a line is made for: the one the page is on where Connect runs there, else Linux (Q0480). And what a person calls the place to paste it, and types there. */
export const lineFor = (on: System | undefined): System => (on && CONNECT_RUNS_ON.includes(on) ? on : "linux");
export const terminalOn = (on: System | undefined) => (lineFor(on) === "windows" ? { a: "PowerShell", the: "PowerShell", start: "qixi-connect start" } : { a: "a terminal", the: "the terminal", start: "~/.local/bin/qixi-connect start" });

/** `qixi`: this Qixi's address, without a slash at the end. `code`: works once, for 15 minutes. `setup`: the program's SHA-256, as the server says; Windows has a file of its own. */
export function connectStep(qixi: string, code: string, setup: string | undefined, on?: System, setupWindows?: string): ConnectLines {
  const system = lineFor(on), sum = system === "windows" ? setupWindows : setup;
  return { line: sum && setupLine(qixi, code, sum, system), have: pairingLine(qixi, code) };
}

/** What the terminal asks (apps/connect/src/main.ts), so that nobody is surprised there. Claude Code is looked for only once it is connected (Q0470). */
export const terminalAsks = (host: string, person: string, ai: ConnectAi = "codex"): string => `${ai === "claude" ? "Codex: not found…" : "Codex: ready"}
Connect to ${host} as ${person}?
(yes/no) yes${ai === "claude" ? "\nClaude Code: ready" : ""}
Start by itself from now on, when
you sign in to this computer?
(yes/no) yes`;
