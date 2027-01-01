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

/** The yes on the computer itself (Q0571). By its whole path: a terminal that was open before doesn't find the short name. */
export const ALLOW_ANTIGRAVITY = "~/.local/bin/qixi-connect allow antigravity";
/** What can't be promised of it (Q0271), said before it is set up. */
export const ANTIGRAVITY_AS_IT_IS = "Antigravity can't be proven to keep to Qixi's tools: its own web search and helpers are ended only once they begin. The program itself also gets your desktop's whole keyring, where other passwords may be, and can reach your home network and that desktop. It is given none of your files and no commands.";

export const copyText = (text: string, done: () => void, failed: (why: string) => void): void => void Promise.resolve().then(() => navigator.clipboard.writeText(text)).then(done, () => failed("The browser didn't copy it: press Copy beside it, or select the text and copy that."));

/** `qixi`: this Qixi's address, without a slash at the end. `code`: works once, for 15 minutes. `setup`: the program's SHA-256, as the server says. */
export const connectStep = (qixi: string, code: string, setup: string | undefined): ConnectLines => ({ line: setup && setupLine(qixi, code, setup), have: pairingLine(qixi, code) });

/** What the terminal asks (apps/connect/src/main.ts), so that nobody is surprised there. Claude Code is looked for only once it is connected (Q0470). */
export const terminalAsks = (host: string, person: string, ai: ConnectAi = "codex"): string => `${ai === "codex" ? "Codex: ready" : "Codex: not found…"}
Connect to ${host} as ${person}?
(yes/no) yes${ai === "claude" ? "\nClaude Code: ready" : ai === "antigravity" ? "\nUse Antigravity too?\n(yes/no) yes\nAntigravity: ready" : ""}
Start by itself from now on, when
you sign in to this computer?
(yes/no) yes`;
