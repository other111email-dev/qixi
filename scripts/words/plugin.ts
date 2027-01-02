/**
 * The interface's languages in both apps' builds (Qixi Q0560): wraps the English in the source (transform.ts), and serves
 * each dictionary as one file that only a page in that language asks for.
 *
 * The page's first script (put in index.html here) looks at the choice kept on this device, else at the browser's language, and
 * for Chinese writes a `<script>` for the dictionary. An ordinary script comes before every module, so each word is there
 * when the first line of the app runs, also words kept in constants. A page in English asks for nothing more.
 */
import { createHash } from "node:crypto";
import { join } from "node:path";
import { keyIn, LANGS, placesOf, readDictionary, readPicked, ROOT, shown, WORDS } from "./files.ts";
import { type Node, transformWords } from "./transform.ts";

const file = (lang: string): string => {
  const { dict, server } = readDictionary(lang);
  // `lang` with the dictionary, not before: a page whose dictionary didn't come is in English, and says so.
  return `document.documentElement.lang=${JSON.stringify(lang)};window.__qixiWords=${JSON.stringify({ lang, dict, server })};`.replace(/\u2028|\u2029/g, " ");
};

/** Kept short: it is in every page. The rule for Chinese is `languageOf` (packages/core/src/words.ts); words.test.ts holds the two together. */
export const firstScript = (urls: Record<string, string>): string =>
  `(function(){var u=${JSON.stringify(urls)},c;try{c=localStorage.getItem("qixi.language")}catch(e){}` +
  `var a=(navigator.languages&&navigator.languages[0])||navigator.language||"";` +
  `if(c!=="en"&&!u[c])c=/^zh\\b/i.test(a)&&!/hant|-(tw|hk|mo)\\b/i.test(a)?"zh-CN":"en";` +
  `if(u[c])document.write('<script src="'+u[c]+'"><\\/script>')})()`;

interface Context { parse(code: string, o?: { lang?: string }): unknown; emitFile(f: { type: "asset"; fileName: string; source: string }): string; addWatchFile(f: string): void }
interface Server { middlewares: { use(f: (req: { url?: string }, res: { setHeader(k: string, v: string): void; end(s: string): void }, next: () => void) => void): void } }

export function words() {
  let base = "/", serve = false;
  const dicts = LANGS.map(readDictionary), places = placesOf(dicts), picked = readPicked();
  const T = JSON.stringify(join(ROOT, "packages/core/src/words.ts")), X = JSON.stringify(join(ROOT, "packages/ui/src/words-jsx.ts"));
  const built = Object.fromEntries(LANGS.map((l) => { const s = file(l); return [l, { s, name: `assets/words-${l}-${createHash("sha256").update(s).digest("hex").slice(0, 8)}.js` }]; }));
  return {
    name: "qixi-words",
    enforce: "pre" as const,
    configResolved(c: { base: string; command: string }) {
      base = c.base;
      serve = c.command === "serve";
    },
    transform: {
      filter: { id: /\.tsx?(\?|$)/ },
      handler(this: Context, code: string, id: string) {
        // The unit tests read the source as it stands.
        const f = process.env.VITEST ? undefined : shown(id);
        if (!f) return undefined;
        const r = transformWords(code, this.parse(code, { lang: f.endsWith("x") ? "tsx" : "ts" }) as Node, { picked: picked(f), key: keyIn(f, places) });
        if (!r.code) return undefined;
        const own = [r.code.includes("__s(") && "t as __s", r.code.includes("__l()") && "locale as __l"].filter(Boolean).join(", "), x = r.code.includes("__x(");
        // On the first line, so that every line keeps its number.
        return { code: `${own ? `import { ${own} } from ${T};` : ""}${x ? `import { __x } from ${X};` : ""}${r.code}`, map: null };
      },
    },
    configureServer(server: Server) {
      server.middlewares.use((req, res, next) => {
        const lang = LANGS.find((l) => req.url?.split("?")[0]!.endsWith(`/@qixi-words/${l}.js`));
        if (!lang) return next();
        res.setHeader("content-type", "text/javascript; charset=utf-8");
        res.setHeader("cache-control", "no-cache");
        res.end(file(lang));
      });
    },
    transformIndexHtml: {
      order: "pre" as const,
      handler: () => [{ tag: "script", injectTo: "head" as const, children: firstScript(Object.fromEntries(LANGS.map((l) => [l, base + (serve ? `@qixi-words/${l}.js` : built[l]!.name)]))) }],
    },
    generateBundle(this: Context) {
      for (const b of Object.values(built)) this.emitFile({ type: "asset", fileName: b.name, source: b.s });
    },
  };
}
export { WORDS };
