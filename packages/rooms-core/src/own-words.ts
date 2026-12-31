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
