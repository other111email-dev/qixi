/** Removes `//` and `/* *\/` comments, keeping strings, templates and everything else (line breaks kept, so line numbers stay). */
export function stripComments(src: string): string {
  let out = "";
  let i = 0;
  let quote: string | undefined;
  while (i < src.length) {
    const c = src[i]!, n = src[i + 1];
    if (quote) {
      out += c;
      if (c === "\\") { out += n ?? ""; i += 2; continue; }
      // A '…' or "…" string ends at its line: an apostrophe in JSX text ("don't") or a regex isn't a string.
      if (c === quote || (c === "\n" && quote !== "`")) quote = undefined;
      i++;
      continue;
    }
    if (c === '"' || c === "'" || c === "`") { quote = c; out += c; i++; continue; }
    // `//` right after a URL scheme (`https://` in JSX text, outside any quote) is a link, not a comment: keep the line.
    if (c === "/" && n === "/" && !/\b(https?|file|ftp|wss?):$/i.test(out)) { while (i < src.length && src[i] !== "\n") i++; continue; }
    if (c === "/" && n === "*") {
      const end = src.indexOf("*/", i + 2);
      const stop = end < 0 ? src.length : end + 2;
      out += src.slice(i, stop).replace(/[^\n]/g, "");
      i = stop;
      continue;
    }
    // A regex literal (a `/` where a value starts): copied as it is, so its quotes don't open a string.
    if (c === "/" && /[(,=:[!&|?{};+\-*%<>~^]$|^$|\breturn$/.test(out.trimEnd().slice(-6))) {
      let j = i + 1, cls = false;
      while (j < src.length && src[j] !== "\n") {
        const d = src[j]!;
        if (d === "\\") { j += 2; continue; }
        if (d === "[") cls = true;
        else if (d === "]") cls = false;
        else if (d === "/" && !cls) break;
        j++;
      }
      if (src[j] === "/") { out += src.slice(i, j + 1); i = j + 1; continue; }
    }
    out += c;
    i++;
  }
  return out;
}
