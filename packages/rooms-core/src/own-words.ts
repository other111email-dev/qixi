/** The words that are the writer's own as far as Markdown says so: without quotes and code, which are mostly pasted. */
export function ownWords(text: string): string {
  const out: string[] = [];
  let fence: string | undefined;
  for (const l of text.split("\n")) {
    const f = /^ {0,3}(`{3,}|~{3,})/.exec(l)?.[1];
    if (fence !== undefined) {
      if (f && f[0] === fence[0] && f.length >= fence.length) fence = undefined;
      continue;
    }
    if (f) fence = f;
    else if (!/^\s*>/.test(l)) out.push(l.replace(/(?<!`)(`+)(?!`).*?[^`]\1(?!`)/g, " "));
  }
  return out.join("\n");
}

/**
 * A message with what it quotes taken apart: `own` has "(quote 1)" where the first one stood. Who writes ">" before a line shows somebody else's words,
 * and an AI must not take them for the writer's. ">>>", as Discord has it, quotes all that follows. In code ">" is no quote.
 */
export function apartFromQuotes(text: string): { own: string; quotes: string[] } {
  const own: string[] = [], quotes: string[][] = [];
  let fence: string | undefined, open: string[] | undefined, rest = false;
  for (const l of text.split("\n")) {
    const f = rest ? undefined : /^ {0,3}(`{3,}|~{3,})/.exec(l)?.[1];
    const q = rest ? l : fence === undefined ? /^\s*>(.*)$/.exec(l)?.[1] : undefined;
    if (q !== undefined) {
      if (!open) quotes.push((open = [])), own.push(`(quote ${quotes.length})`);
      if (/^\s*>>>\s/.test(l)) rest = true;
      open.push(rest ? l.replace(/^\s*>>>\s/, "") : q.replace(/^ /, ""));
      continue;
    }
    open = undefined;
    if (f) fence = fence === undefined ? f : f[0] === fence[0] && f.length >= fence.length ? undefined : fence;
    own.push(l);
  }
  return { own: own.join("\n"), quotes: quotes.map((x) => x.join("\n")) };
}
