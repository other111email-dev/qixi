/**
 * Answering one message (Ben, 2026-12-31: "Will it include reactions and quotes like signal too?"). The answered words go with the answer as a
 * Markdown quote before it, so every reader has them: a person here, an AI, a program, and Discord. In the box they aren't letters to type
 * among but a strip over it, with an × to leave them out; what the box keeps, over a reload too, is still one text.
 */
import type { MoreItem } from "../safety/MoreMenu.tsx";

/** The longest quote, in letters: enough to know which message is meant. Chosen. */
const QUOTED = 300;
/** The answered words and whose they are, and room for one's own under them. What is quoted calls nobody. */
export function quoted(who: string, text: string): string {
  // A quote within what is quoted is left out, and so is what would make it long.
  const own = text.replace(/^>.*\n?/gm, "").replace(/\s*\n\s*/g, "\n").trim(), short = own.length > QUOTED ? `${own.slice(0, QUOTED).trimEnd()}…` : own;
  // The strip finds the name by its colon: "qwen3:8b" and "Kai :)" keep theirs as a look-alike.
  const name = who.replace(/\s+/g, " ").replace(/:/g, "\ua789").trim().slice(0, 80) || "Somebody";
  return `${`${name}: ${short}`.replace(/^/gm, "> ")}\n\n`;
}
/** What stands in a box: `quote`, letter for letter, if it begins with one of ours, and the rest, which is typed in. */
export function boxQuote(text: string): { quote: string; body: string } {
  const quote = /^> [^\n:]{1,80}: .*\n(?:> .*\n)*\n/.exec(text)?.[0] ?? "";
  return { quote, body: text.slice(quote.length) };
}
/** A message that begins with a quote, in its two parts. */
export function quoteOf(text: string): { quote?: string; rest: string } {
  const m = /^(?:>.*(?:\n|$))+/.exec(text);
  return m ? { quote: m[0].replace(/^> ?/gm, "").trim(), rest: text.slice(m[0].length).replace(/^\n+/, "") } : { rest: text };
}
/** `put`: the quote into the message box of this chat, in place of another there, before what already stands in it. */
export const replyItem = (who: string, text: string, put: (quote: string) => void): MoreItem => ({
  label: "Reply",
  run: () => {
    put(quoted(who, text));
    // At once, or a phone doesn't bring up its keyboard; the cursor goes to the end when the words are there.
    const box = [...document.querySelectorAll<HTMLTextAreaElement>(".chat-input textarea")].find((b) => b.offsetParent);
    box?.focus();
    requestAnimationFrame(() => box?.setSelectionRange(box.value.length, box.value.length));
  },
});
export function QuoteStrip({ quote, drop }: { quote: string; drop(): void }) {
  if (!quote) return null;
  const words = quoteOf(quote).quote ?? "", at = words.indexOf(": ");
  return (
    <div className="chat-reply" role="group" aria-label="Your answer to">
      <div className="room-quote"><b>{words.slice(0, at)}</b><span>{words.slice(at + 2)}</span></div>
      <button type="button" className="mini close" aria-label="Answer without the quote" onMouseDown={(e) => e.preventDefault()} onClick={drop}>×</button>
    </div>
  );
}
