/**
 * Browser tile, desktop app only (PLAN §5.9, D0088, D0092, D0104, D0146).
 * When Zhinü runs in a browser (PC or phone) there is no browser tile
 * (D0146): web-links.tsx sends pages to the person's own browser and product
 * links to the Parts panel.
 *
 * In the desktop app: real Chromium pages in Electron <webview>s, one per tab,
 * each locked down the same way by apps/zhinu/desktop/main.mjs (sandboxed, no Node,
 * no preload, its own "persist:zhinu-browser" storage so logins persist,
 * http/https only, no permissions). Links that would open a window open a new
 * tab here. Address bar, back / forward / reload, Digi-Key / Mouser / LCSC,
 * Open ↗, and a part bar on product pages. A PDF a page would download opens
 * in the PDF tab.
 *
 * Draw works on the pages (D0107, D0146): the shown tab is a draw target whose
 * place is the page's address, in CSS px of the page from the document's
 * top-left, so ink scrolls with the page, hides when another page is shown
 * and comes back with it. Show the chat takes a capture of the visible page
 * (capturePage) with the ink on it, and the words under the ink.
 *
 * Nothing is loaded until the person or an agent opens an address (D0009).
 */
import "./workbench.css";
import { type InkSpace, type PageWord, placeName, recognizeProductUrl, webInkUrl, wordsInBox } from "@zhinu/core";
import { useEffect, useMemo, useRef, useState } from "react";
import { useZhinu } from "../context.tsx";
import { type DrawTarget, useDrawing, useDrawTarget } from "@qixi/workbench";
import { inDesktopApp, type OpenTab, SEARCHES } from "./tabs.ts";
import { PartBar } from "./web-links.tsx";

/** The parts of Electron's <webview> element this tile uses. */
interface WebView extends HTMLElement {
  src: string;
  loadURL(url: string): Promise<void>;
  getURL(): string;
  getTitle(): string;
  canGoBack(): boolean;
  canGoForward(): boolean;
  goBack(): void;
  goForward(): void;
  reload(): void;
  stop(): void;
  getZoomFactor(): number;
  executeJavaScript(code: string): Promise<unknown>;
  capturePage(): Promise<{ toDataURL(): string; isEmpty(): boolean }>;
}

/** What was typed → an address: a URL as is, "digikey.com/…" with https, other text a distributor search. */
export function addressOf(typed: string, search: (q: string) => string): string | undefined {
  const t = typed.trim();
  if (!t) return undefined;
  if (/^https?:\/\//i.test(t)) return t;
  if (/^[\w-]+(\.[\w-]+)+(:\d+)?(\/\S*)?$/.test(t)) return `https://${t}`;
  return search(t);
}

const hostOf = (url: string) => {
  try {
    return new URL(url).host;
  } catch {
    return url;
  }
};
const newId = () => Math.random().toString(36).slice(2, 10);

/** One tab's state, as the tile's chrome shows it. */
interface TabState {
  id: string;
  /** The address it opened with (its page is made then; nothing loads before). */
  first?: string;
  url: string;
  title: string;
  loading: boolean;
  back: boolean;
  forward: boolean;
  failed?: string | undefined;
}
const emptyTab = (): TabState => ({ id: newId(), url: "", title: "", loading: false, back: false, forward: false });
/** One tab's page, for the chrome's buttons. */
interface TabControls {
  open(url: string): void;
  back(): void;
  forward(): void;
  reload(): void;
  stop(): void;
}

export function BrowserPanel(p: OpenTab) {
  // Only the desktop app has a browser tile (D0146); the dock doesn't open one elsewhere, but say so if it does.
  if (!inDesktopApp()) {
    return (
      <div className="wb browser-panel" data-desktop="no">
        <div className="wb-message">
          <p>The browser tile is in the Zhinü desktop app. Here, pages open in your own browser and product links in the Parts panel.</p>
          {p.url && <p><a className="mini" href={p.url} target="_blank" rel="noopener noreferrer">Open {hostOf(p.url)} ↗</a></p>}
        </div>
      </div>
    );
  }
  return <DesktopBrowser {...p} />;
}

function DesktopBrowser(p: OpenTab) {
  const [tabs, setTabs] = useState<TabState[]>(() => [emptyTab()]);
  const [active, setActive] = useState(() => tabs[0]!.id);
  const controls = useRef(new Map<string, TabControls>());
  const tab = tabs.find((t) => t.id === active) ?? tabs[0]!;
  const [typed, setTyped] = useState("");
  // Where text that isn't an address is searched: the last shop button used.
  const [site, setSite] = useState(0);
  const link = useMemo(() => (tab.url ? recognizeProductUrl(tab.url) : undefined), [tab.url]);

  const patch = (id: string, s: Partial<TabState>) => setTabs((ts) => ts.map((t) => (t.id === id ? { ...t, ...s } : t)));
  // The address bar follows the shown tab.
  useEffect(() => setTyped(tab.url), [active, tab.url]);

  /** Open an address in the shown tab. */
  const go = (url: string) => {
    setTyped(url);
    const c = controls.current.get(tab.id);
    patch(tab.id, { url, failed: undefined, ...(c || tab.first ? {} : { first: url }) });
    c?.open(url);
  };
  /** A new tab, shown, with an address or empty. */
  const addTab = (url?: string) => {
    const t = { ...emptyTab(), ...(url ? { first: url, url } : {}) };
    setTabs((ts) => [...ts, t]);
    setActive(t.id);
  };
  const closeTab = (id: string) => {
    const i = tabs.findIndex((t) => t.id === id);
    const rest = tabs.filter((t) => t.id !== id);
    const left = rest.length ? rest : [emptyTab()];
    setTabs(left);
    if (id === active) setActive(left[Math.min(i, left.length - 1)]!.id);
  };

  // A new address from outside (an agent, the PDF tab, a pasted link): in the shown tab if it's empty, else a new tab.
  useEffect(() => {
    if (!p.url) return;
    if (!tab.url && !tab.first) go(p.url);
    else addTab(p.url);
  }, [p.url]);
  // A link on a page that would open a window: a new tab (main.mjs, D0146).
  useEffect(() => {
    const on = (e: Event) => {
      const url = (e as CustomEvent<{ url: string }>).detail?.url;
      if (url && /^https?:\/\//i.test(url)) addTab(url);
    };
    window.addEventListener("zhinu-browser-tab", on);
    return () => window.removeEventListener("zhinu-browser-tab", on);
  });

  const submit = () => {
    const a = addressOf(typed, SEARCHES[site]!.url);
    if (a) go(a);
  };
  /** A shop button: search what's typed there, or the part this page is for, else its home page. */
  const shop = (i: number) => {
    setSite(i);
    const t = typed.trim();
    const q = t && t !== tab.url && !/^https?:\/\//i.test(t) ? t : link?.mpn ?? link?.partNumber;
    go(q ? SEARCHES[i]!.url(q) : SEARCHES[i]!.home);
  };
  const c = controls.current.get(tab.id);

  return (
    <div className="wb browser-panel" data-url={tab.url} data-desktop="yes" data-tabs={tabs.length}>
      <div className="browser-tabs" role="tablist" aria-label="Browser tabs">
        {tabs.map((t) => (
          <span key={t.id} className={`chip browser-tab${t.id === active ? " on" : ""}`} role="tab" aria-selected={t.id === active} title={t.url || "New tab"}>
            <button className="browser-tab-name" onClick={() => setActive(t.id)}>{t.loading ? "… " : ""}{t.title || (t.url ? hostOf(t.url) : "New tab")}</button>
            {tabs.length > 1 && <button className="browser-tab-close" onClick={() => closeTab(t.id)} aria-label={`Close ${t.title || "tab"}`} title="Close the tab">✕</button>}
          </span>
        ))}
        <button className="mini" onClick={() => addTab()} title="New tab" aria-label="New tab">＋</button>
      </div>
      <div className="wb-bar browser-bar">
        <span className="browser-nav">
          <button onClick={() => c?.back()} disabled={!tab.back} title="Back" aria-label="Back">←</button>
          <button onClick={() => c?.forward()} disabled={!tab.forward} title="Forward" aria-label="Forward">→</button>
          <button onClick={() => (tab.loading ? c?.stop() : c?.reload())} disabled={!c} title={tab.loading ? "Stop loading" : "Reload the page"} aria-label={tab.loading ? "Stop" : "Reload"}>{tab.loading ? "✕" : "↻"}</button>
        </span>
        <form className="browser-address" onSubmit={(e) => (e.preventDefault(), submit())}>
          <input value={typed} onChange={(e) => setTyped(e.target.value)} placeholder={`Address, product link, or a part to search at ${SEARCHES[site]!.name}`} aria-label="Address" spellCheck={false} inputMode="url" />
          <button type="submit">Go</button>
        </form>
        <span className="browser-shops">
          {SEARCHES.map((s, i) => (
            <button key={s.name} onClick={() => shop(i)} aria-pressed={site === i} title={`Search ${s.name} for what's typed (or this part), or open ${s.home}`}>{s.name}</button>
          ))}
          {tab.url && (
            <a className="button" href={tab.url} target="_blank" rel="noopener noreferrer" title="Open this page in your own web browser">Open ↗</a>
          )}
        </span>
      </div>
      {link && <PartBar link={link} />}
      <div className="wb-body browser-body">
        {tab.title && <div className="browser-title muted" aria-live="polite">{tab.loading ? "Loading… " : ""}{tab.title}</div>}
        {tab.failed && <div className="wb-message error" role="alert">Couldn't load the page: {tab.failed}</div>}
        {!tab.url && (
          <div className="wb-message">
            <p>Nothing is loaded until you open a page. Type or paste an address or a product link, or type a part number and pick Digi-Key, Mouser or LCSC. Draw works on pages: the ink stays on the page as it scrolls.</p>
          </div>
        )}
        <div className="browser-pages">
          {tabs.map((t) => t.first && (
            <BrowserPage key={t.id} id={t.id} first={t.first} shown={t.id === active} onState={(s) => patch(t.id, s)} controls={(x) => (x ? controls.current.set(t.id, x) : controls.current.delete(t.id))} />
          ))}
        </div>
      </div>
    </div>
  );
}

/** What the page reports, for drawing on it: scroll, zoom and size, in page CSS px. */
type View = { sx: number; sy: number; zoom: number; w: number; h: number };
const VIEW_JS = `[scrollX, scrollY, document.documentElement.scrollWidth, document.documentElement.scrollHeight]`;
/** The words in and around the visible part of the page with their boxes in page px (for describing ink, D0146). */
const WORDS_JS = `(() => {
  const out = [], vh = innerHeight, sx = scrollX, sy = scrollY;
  const walk = document.createTreeWalker(document.body || document.documentElement, NodeFilter.SHOW_TEXT);
  const range = document.createRange();
  let n;
  while ((n = walk.nextNode()) && out.length < 4000) {
    const text = n.textContent;
    if (!text || !text.trim()) continue;
    range.selectNodeContents(n);
    const b = range.getBoundingClientRect();
    if (!b.width || b.bottom < -vh || b.top > 2 * vh) continue;
    const re = /\\S+/g;
    let m;
    while ((m = re.exec(text)) && out.length < 4000) {
      range.setStart(n, m.index);
      range.setEnd(n, m.index + m[0].length);
      const r = range.getBoundingClientRect();
      if (r.width && r.height) out.push({ t: m[0], x: r.left + sx, y: r.top + sy, w: r.width, h: r.height });
    }
  }
  return out;
})()`;

/** One tab's <webview>, made with its first address; the shown tab is a draw target (D0146). */
function BrowserPage(o: { id: string; first: string; shown: boolean; onState(s: Partial<TabState>): void; controls(c: TabControls | undefined): void }) {
  const z = useZhinu();
  const host = useRef<HTMLDivElement>(null);
  const view = useRef<WebView | null>(null);
  const [page, setPage] = useState({ url: "", title: "" });
  const pv = useRef<View>({ sx: 0, sy: 0, zoom: 1, w: 0, h: 0 });
  const words = useRef<PageWord[]>([]);
  const report = useRef(o.onState);
  report.current = o.onState;
  const ctl = useRef(o.controls);
  ctl.current = o.controls;

  useEffect(() => {
    if (!host.current) return;
    const wv = host.current.ownerDocument.createElement("webview") as WebView;
    wv.setAttribute("partition", "persist:zhinu-browser");
    wv.setAttribute("webpreferences", "contextIsolation=yes,sandbox=yes,javascript=yes");
    // Lets a page ask for a window, so main.mjs's window-open handler sees it and opens a tab here instead (it never allows a window).
    wv.setAttribute("allowpopups", "");
    wv.className = "browser-view";
    wv.src = o.first;
    const sync = () => {
      try {
        const url = wv.getURL();
        report.current({ url, back: wv.canGoBack(), forward: wv.canGoForward() });
        setPage((p) => (p.url === url ? p : { url, title: wv.getTitle() }));
      } catch {
        /* not attached yet */
      }
    };
    wv.addEventListener("did-navigate", sync);
    wv.addEventListener("did-navigate-in-page", sync);
    wv.addEventListener("page-title-updated", () => {
      const title = wv.getTitle();
      report.current({ title });
      setPage((p) => ({ ...p, title }));
    });
    wv.addEventListener("did-start-loading", () => report.current({ loading: true, failed: undefined }));
    wv.addEventListener("did-stop-loading", () => (report.current({ loading: false }), sync()));
    wv.addEventListener("did-fail-load", (e) => {
      const ev = e as unknown as { errorCode: number; errorDescription: string; isMainFrame: boolean };
      if (ev.isMainFrame && ev.errorCode !== -3) report.current({ failed: `${ev.errorDescription}. Are you online?` });
    });
    // While drawing, the wheel over the page comes from the ink surface as a made-up event (D0107): scroll the page.
    wv.addEventListener("wheel", (e) => {
      if (e.isTrusted) return;
      e.preventDefault();
      const r = wv.getBoundingClientRect(), k = pv.current.zoom || 1;
      const x = (e.clientX - r.left) / k, y = (e.clientY - r.top) / k;
      void wv.executeJavaScript(`(() => { let n = document.elementFromPoint(${x}, ${y}); for (; n && n !== document.documentElement && n !== document.body; n = n.parentElement) { const s = getComputedStyle(n); if (/(auto|scroll)/.test(s.overflowY + s.overflowX) && (n.scrollHeight > n.clientHeight || n.scrollWidth > n.clientWidth)) { n.scrollBy(${e.deltaX}, ${e.deltaY}); return; } } scrollBy(${e.deltaX}, ${e.deltaY}); })()`).catch(() => undefined);
    });
    host.current.appendChild(wv);
    view.current = wv;
    ctl.current({
      open: (url) => void wv.loadURL(url).catch(() => undefined),
      back: () => wv.goBack(),
      forward: () => wv.goForward(),
      reload: () => wv.reload(),
      stop: () => wv.stop(),
    });
    return () => {
      ctl.current(undefined);
      wv.remove();
      view.current = null;
    };
  }, []);

  // Follow the page's scroll while it matters: drawing, or ink saved on this page.
  const drawing = useDrawing();
  const key = page.url ? webInkUrl(page.url) : "";
  const hasInk = useMemo(() => !!key && Object.values(z.project?.overlays ?? {}).some((x) => x.ink?.space.type === "web" && webInkUrl(x.ink.space.url) === key), [z.project?.overlays, key]);
  const [, setTick] = useState(0);
  useEffect(() => {
    // A new page starts at the top, until it says where it is.
    pv.current = { ...pv.current, sx: 0, sy: 0 };
    words.current = [];
  }, [key]);
  useEffect(() => {
    if (!o.shown || !key || (!drawing && !hasInk)) return;
    let stop = false, busy = false, raf = 0;
    const poll = () => {
      if (stop) return;
      const wv = view.current;
      if (wv && !busy) {
        busy = true;
        wv.executeJavaScript(VIEW_JS).then((v) => {
          const [sx, sy, w, h] = v as number[];
          let zoom = 1;
          try {
            zoom = wv.getZoomFactor() || 1;
          } catch {
            /* not attached */
          }
          const was = pv.current;
          pv.current = { sx: sx ?? 0, sy: sy ?? 0, zoom, w: w ?? 0, h: h ?? 0 };
          if (was.sx !== pv.current.sx || was.sy !== pv.current.sy || was.zoom !== zoom) setTick((t) => t + 1);
        }, () => undefined).finally(() => (busy = false));
      }
      raf = requestAnimationFrame(poll);
    };
    poll();
    return () => ((stop = true), cancelAnimationFrame(raf));
  }, [o.shown, key, drawing, hasInk]);

  const space: InkSpace | undefined = key && /^https?:\/\//i.test(key) ? { type: "web", url: key, ...(page.title ? { title: page.title.slice(0, 120) } : {}) } : undefined;
  const target = o.shown && space
    ? webTarget(`web:${o.id}`, () => view.current, space, () => pv.current, () => words.current, async () => {
        const wv = view.current;
        if (!wv) return undefined;
        const [img, list] = await Promise.all([wv.capturePage(), wv.executeJavaScript(WORDS_JS).catch(() => [])]);
        words.current = Array.isArray(list) ? (list as PageWord[]) : [];
        if (img.isEmpty()) return undefined;
        const image = new Image();
        image.src = img.toDataURL();
        await image.decode();
        return { image, rect: wv.getBoundingClientRect() };
      })
    : undefined;
  useDrawTarget(target);

  return <div ref={host} className={`browser-page${o.shown ? "" : " hidden"}`} data-tab={o.id} data-url={page.url} aria-hidden={!o.shown} />;
}

/**
 * A web page as a draw target (D0146): its place is the page's address, in CSS px of the page
 * at 100 % zoom from the document's top-left corner. Screen ↔ page uses the page's scroll and
 * zoom as last read from it.
 */
export function webTarget(id: string, el: () => Element | null | undefined, space: InkSpace, view: () => View, words: () => PageWord[], snapshot?: DrawTarget["snapshot"]): DrawTarget {
  const rect = () => el()?.getBoundingClientRect() ?? new DOMRect();
  return {
    id,
    el,
    spaceAt: () => space,
    spaces: () => [space],
    toSpace(_s, x, y) {
      const r = rect(), v = view();
      return { x: (x - r.left) / v.zoom + v.sx, y: (y - r.top) / v.zoom + v.sy };
    },
    toClient(_s, p) {
      const r = rect(), v = view();
      return { x: r.left + (p.x - v.sx) * v.zoom, y: r.top + (p.y - v.sy) * v.zoom };
    },
    pxPerUnit: () => view().zoom,
    name: () => placeName(space),
    info: () => {
      const v = view();
      return { name: placeName(space), ...(v.w && v.h ? { size: { w: v.w, h: v.h } } : {}), wordsIn: (b) => wordsInBox(words(), b) };
    },
    under: () => [],
    ...(snapshot ? { snapshot } : {}),
  };
}
