/** Reading C++ source without a parser (D0528). One pass over the text each: a source may come from someone else. */

/** Source with comments and strings blanked, every character and line in its place. */
export function bare(src: string): string {
  const out: string[] = [];
  let kept = 0, i = 0;
  const blank = (to: number) => {
    out.push(src.slice(kept, i), src.slice(i, to).replace(/[^\n]/g, " "));
    kept = i = to;
  };
  while (i < src.length) {
    const c = src[i]!;
    if (c === "/" && src[i + 1] === "*") {
      const e = src.indexOf("*/", i + 2);
      blank(e < 0 ? src.length : e + 2);
    } else if (c === "/" && src[i + 1] === "/") {
      const e = src.indexOf("\n", i);
      blank(e < 0 ? src.length : e);
    } else if (c === '"' || c === "'") {
      let e = i + 1;
      while (e < src.length && src[e] !== c && src[e] !== "\n") e += src[e] === "\\" && src[e + 1] !== "\n" ? 2 : 1;
      blank(Math.min(src.length, src[e] === c ? e + 1 : e));
    } else i++;
  }
  return out.join("") + src.slice(kept);
}

/** Most text before a "{" that is looked at for a function's head. */
const HEAD = 600;
const FUNCTION = /^[ \t]*((?:(?:static|inline|const|unsigned|signed|long|short|struct|enum)\s+)*[A-Za-z_][\w:]*(?:\s*[*&]+\s*|\s+))([A-Za-z_]\w*)\s*\(([^(){};]*)\)\s*\{$/m;

/** The functions written at the top level (outside any braces), where each begins and its declaration. */
export function functionHeads(src: string): { at: number; line: string }[] {
  const text = bare(src), out: { at: number; line: string }[] = [];
  let depth = 0, from = 0;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (c === ";" && depth <= 0) from = i + 1;
    else if (c === "}") {
      depth--;
      from = i + 1;
    } else if (c === "{") {
      if (depth <= 0) {
        const start = Math.max(from, i - HEAD);
        const m = FUNCTION.exec(text.slice(start, i + 1));
        const at = m ? start + m.index : -1;
        if (m && (at === 0 || text[at - 1] === "\n") && !/^(?:else|return|new|do|class|namespace|extern)\b/.test(m[1]!.trim()) && !/^(?:if|for|while|switch|main)$/.test(m[2]!) && !m[3]!.includes("="))
          out.push({ at, line: `${m[1]!.trim()} ${m[2]}(${m[3]!.replace(/\s+/g, " ").trim()});` });
      }
      depth++;
      from = i + 1;
    }
  }
  return out;
}
