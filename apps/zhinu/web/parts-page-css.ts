/**
 * The parts page's styles (Qixi Q0574): the editor's own rules, only those for what the page shows, so qixi.app doesn't
 * load the whole style.css, and its rules for `body`, `h1` or `a` don't reach the rest of the site.
 */
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";

const USED = /\.(libview|splitter|fp-preview|fp-warn|badge|chip|muted)(?![\w-])|\.libview-[\w-]+|\.splitter-[\w-]+/;

/** A style sheet's top-level rules: what is before the brace, and what is inside. */
export function rules(css: string): { head: string; body: string }[] {
  const text = css.replace(/\/\*[\s\S]*?\*\//g, ""), out: { head: string; body: string }[] = [];
  let depth = 0, start = 0, open = 0;
  for (let i = 0; i < text.length; i++) {
    if (text[i] === "{" && depth++ === 0) open = i;
    else if (text[i] === "}" && --depth === 0) { out.push({ head: text.slice(start, open).trim(), body: text.slice(open + 1, i).trim() }); start = i + 1; }
    else if (text[i] === ";" && depth === 0) start = i + 1;
  }
  return out;
}
/** The rules whose every selector is about something in USED; in @container and @media too. */
export function pick(css: string, used = USED): string {
  return rules(css).flatMap(({ head, body }) => {
    if (/^@(container|media)/.test(head)) { const inner = pick(body, used); return inner ? [`${head} { ${inner} }`] : []; }
    return !head.startsWith("@") && head.split(/,(?![^(]*\))/).every((s) => used.test(s)) ? [`${head} { ${body} }`] : [];
  }).join("\n");
}
export function partsPageCss(): string {
  const req = createRequire(import.meta.url), read = (f: string) => readFileSync(req.resolve(f), "utf8");
  // The palette on the page's own element only, in place of the whole document.
  return [pick(read("@qixi/ui/palettes/zhinu.css"), /data-palette/), pick(read("@qixi/ui/style.css")), readFileSync(new URL("./src/parts-page/page.css", import.meta.url), "utf8")].join("\n").replaceAll(/:root(\[data-theme="dark"\])?:not\(\[data-palette\]\),\s*/g, "");
}
