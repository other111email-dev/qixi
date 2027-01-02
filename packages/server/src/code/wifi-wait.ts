/**
 * Loops in an ESP32's program that wait for Wi-Fi without end (Q0160): Wi-Fi isn't simulated, so the program never goes on
 * from there, and it is said before the run. Found in the text, not by running it: a loop on "not connected yet" with
 * nothing else in its condition and no way out in its body. One written in another way isn't found.
 */
import { bare } from "./source-text.ts";

const WAITS = /!=\s*WL_CONNECTED\b|\bWL_CONNECTED\s*!=|!\s*WiFi\s*\.\s*isConnected\b/;
const WAY_OUT = /\b(break|return|goto|throw|restart|esp_restart|abort|esp_deep_sleep\w*|deepSleep|exit)\b/;
/** The position after the bracket that closes the one at `at`; the text's end when none does. */
function closed(text: string, at: number, open: string, close: string): number {
  for (let i = at, depth = 0; i < text.length; i++) {
    if (text[i] === open) depth++;
    else if (text[i] === close && --depth === 0) return i + 1;
  }
  return text.length;
}
/** The block that ends with the "}" at `at`. */
function blockBefore(text: string, at: number): string {
  for (let i = at, depth = 0; i >= 0; i--) {
    if (text[i] === "}") depth++;
    else if (text[i] === "{" && --depth === 0) return text.slice(i, at);
  }
  return "";
}

export function wifiWaits(sources: Record<string, string>): { file: string; line: number }[] {
  const out: { file: string; line: number }[] = [];
  let looked = 0;
  for (const [file, source] of Object.entries(sources)) {
    if (/\.(md|txt)$/i.test(file)) continue;
    const text = bare(source.slice(0, 256 * 1024));
    for (const m of text.matchAll(/\bwhile\s*\(/g)) {
      const from = m.index + m[0].length - 1;
      if (!WAITS.test(text.slice(from, from + 400))) continue;
      if (++looked > 50) return out; // a program for a person has a few; each costs a look through the text
      const to = closed(text, from, "(", ")"), condition = text.slice(from, to);
      // "&&" with a count or a clock ends it.
      if (!WAITS.test(condition) || condition.includes("&&")) continue;
      const after = /\S/.exec(text.slice(to, to + 400)), next = to + (after?.index ?? 0), before = text.slice(0, m.index).trimEnd();
      const body = after?.[0] === "{" ? text.slice(next, closed(text, next, "{", "}")) : after?.[0] !== ";" ? text.slice(next, text.indexOf(";", next) + 1 || undefined) : before.endsWith("}") ? blockBefore(before, before.length - 1) : "";
      if (!WAY_OUT.test(body)) out.push({ file, line: text.slice(0, m.index).split("\n").length });
    }
  }
  return out;
}
/** The same in words, to say before a run. */
export const wifiWaitWords = (sources: Record<string, string>): string[] =>
  wifiWaits(sources).map((w) => `The program waits for Wi-Fi without end at ${w.file}, line ${w.line}. Wi-Fi isn't simulated, so in a run it never goes on from there. On a real board the same happens when the network can't be reached: start what has to work without it first, or give up after some seconds.`);
