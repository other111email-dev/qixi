/**
 * PDF / datasheet tab (PLAN §5.9, D0088): pdf.js (Apache-2.0) with page
 * navigation, zoom, find and text selection. Opened from a file in the design
 * folder, a dropped file, or a web address (downloaded only when opened).
 * Opened as a part's datasheet, it lists the part's pins beside the PDF:
 * clicking one finds it in the datasheet and selects it on the schematic
 * (a first step towards pin-table rows linked to symbol pins).
 * "Datasheet tables" reads its pin table and characteristics beside it
 * (D0135): rows linked to their place on the page, a symbol, a fitted model.
 */
import "./workbench.css";
import { useEffect, useMemo, useRef, useState } from "react";
import { useZhinu } from "../context.tsx";
import { fetchPdf, fileIdOf, inDesktopApp, nameOf, type OpenTab, openTab, readBytes } from "./tabs.ts";
import { useDrawTarget } from "@qixi/workbench";
import { pdfTarget } from "./pdf-ink.ts";
import { DatasheetPane, type PdfHooks } from "./DatasheetPane.tsx";

type Lib = typeof import("pdfjs-dist");
type Viewer = typeof import("pdfjs-dist/web/pdf_viewer.mjs");

let loading: Promise<{ lib: Lib; ui: Viewer }> | undefined;
/** pdf.js and its viewer, loaded the first time a PDF opens (not with the app). */
function loadPdfjs() {
  loading ??= (async () => {
    const lib = await import("pdfjs-dist");
    const worker = await import("pdfjs-dist/build/pdf.worker.min.mjs?url");
    lib.GlobalWorkerOptions.workerSrc = worker.default;
    // The viewer component reads the library from here.
    (globalThis as unknown as { pdfjsLib: Lib }).pdfjsLib = lib;
    await import("pdfjs-dist/web/pdf_viewer.css");
    const ui = await import("pdfjs-dist/web/pdf_viewer.mjs");
    return { lib, ui };
  })();
  return loading;
}

const ZOOMS = [0.25, 0.5, 0.67, 0.8, 0.9, 1, 1.1, 1.25, 1.5, 1.75, 2, 2.5, 3, 4];

export function PdfPanel(p: OpenTab) {
  const z = useZhinu();
  const client = z.src.client;
  const box = useRef<HTMLDivElement>(null);
  const viewerRef = useRef<InstanceType<Viewer["PDFViewer"]>>(null);
  const busRef = useRef<InstanceType<Viewer["EventBus"]>>(null);
  const [error, setError] = useState<string>();
  const [status, setStatus] = useState("Loading…");
  const [page, setPage] = useState(1);
  const [pages, setPages] = useState(0);
  const [pageText, setPageText] = useState("1");
  const [scale, setScale] = useState(1);
  const [query, setQuery] = useState(p.find ?? "");
  const [matches, setMatches] = useState<string>("");
  const [tables, setTables] = useState(false);
  const clickRef = useRef<((page: number, at: { x: number; y: number }) => void) | undefined>(undefined);
  const source = fileIdOf(p) ?? p.url ?? "";
  // Ink on its pages (D0107).
  useDrawTarget(source ? pdfTarget({ id: `pdf:${source}`, doc: source, name: p.title || nameOf(p) || "the PDF", container: () => box.current, scale: () => viewerRef.current?.currentScale ?? 1 }) : undefined);

  useEffect(() => {
    let dead = false;
    let task: { destroy(): Promise<void> } | undefined;
    setError(undefined);
    setStatus(p.url && !fileIdOf(p) ? `Downloading ${new URL(p.url).host}…` : "Loading…");
    void (async () => {
      const [{ lib, ui }, data] = await Promise.all([loadPdfjs(), fileIdOf(p) ? readBytes(client, fileIdOf(p)!) : fetchPdf(client, p.url!)]);
      if (dead) return;
      const bus = new ui.EventBus();
      const link = new ui.PDFLinkService({ eventBus: bus, externalLinkTarget: 2 /* LinkTarget.BLANK: links open outside, never inside the app */ });
      const find = new ui.PDFFindController({ eventBus: bus, linkService: link });
      const container = box.current!;
      const viewer = new ui.PDFViewer({ container, eventBus: bus, linkService: link, findController: find, l10n: new ui.GenericL10n(undefined), annotationMode: lib.AnnotationMode.ENABLE, removePageBorders: false });
      link.setViewer(viewer);
      viewerRef.current = viewer;
      busRef.current = bus;
      bus.on("pagesinit", () => {
        viewer.currentScaleValue = "page-width";
        if (p.page) viewer.currentPageNumber = Math.min(p.page, viewer.pagesCount);
        if (p.find) runFind(p.find, false);
      });
      // A datasheet claim's box (Q0036): outlined once its page is drawn.
      if (p.page && p.box) {
        const want = { page: p.page, ...p.box };
        const onRender = (e: { pageNumber: number }) => {
          if (e.pageNumber !== want.page) return;
          bus.off("pagerendered", onRender);
          hooks.show(want);
        };
        bus.on("pagerendered", onRender);
      }
      bus.on("pagechanging", (e: { pageNumber: number }) => (setPage(e.pageNumber), setPageText(String(e.pageNumber))));
      bus.on("scalechanging", (e: { scale: number }) => setScale(e.scale));
      bus.on("updatefindmatchescount", (e: { matchesCount: { current: number; total: number } }) => setMatches(e.matchesCount.total ? `${e.matchesCount.current} of ${e.matchesCount.total}` : ""));
      bus.on("updatefindcontrolstate", (e: { state: number; matchesCount: { current: number; total: number } }) => {
        if (e.state === 1) setMatches("Not found");
        else if (e.matchesCount.total) setMatches(`${e.matchesCount.current} of ${e.matchesCount.total}`);
      });
      const base = new URL("/pdfjs/", location.href).href;
      const loadingTask = lib.getDocument({ data, cMapUrl: `${base}cmaps/`, cMapPacked: true, standardFontDataUrl: `${base}standard_fonts/`, wasmUrl: `${base}wasm/`, iccUrl: `${base}iccs/`, isEvalSupported: false, enableScripting: false } as Parameters<Lib["getDocument"]>[0]);
      task = loadingTask;
      const pdf = await loadingTask.promise;
      if (dead) return void loadingTask.destroy();
      viewer.setDocument(pdf);
      link.setDocument(pdf);
      setPages(pdf.numPages);
      setStatus("");
    })().catch((e: Error) => !dead && (setError(e.message), setStatus("")));
    return () => {
      dead = true;
      viewerRef.current?.cleanup();
      viewerRef.current = null;
      void task?.destroy();
    };
  }, [source, client]);

  const runFind = (q: string, again: boolean, previous = false) => {
    if (!q.trim()) return setMatches("");
    busRef.current?.dispatch("find", { source: null, type: again ? "again" : "", query: q, caseSensitive: false, entireWord: false, highlightAll: true, findPrevious: previous, matchDiacritics: false, phraseSearch: true });
  };
  useEffect(() => {
    if (p.find && viewerRef.current?.pagesCount) (setQuery(p.find), runFind(p.find, false));
    if (p.page && viewerRef.current?.pagesCount) {
      viewerRef.current.currentPageNumber = p.page;
      if (p.box) hooks.show({ page: p.page, ...p.box });
    }
  }, [p.find, p.page, p.box?.x, p.box?.y]);

  const go = (n: number) => {
    const v = viewerRef.current;
    if (v && n >= 1 && n <= v.pagesCount) v.currentPageNumber = n;
  };
  const zoom = (dir: 1 | -1) => {
    const v = viewerRef.current;
    if (!v) return;
    const cur = v.currentScale;
    const next = dir > 0 ? ZOOMS.find((s) => s > cur + 0.001) : [...ZOOMS].reverse().find((s) => s < cur - 0.001);
    if (next) v.currentScale = next;
  };

  // A part's datasheet: its pins beside the PDF.
  const pins = useMemo(() => {
    if (!p.part || !z.project) return [];
    for (const sheet of Object.values(z.project.sheets)) {
      const s = sheet.symbols.find((x) => x.annotations.some((a) => a.reference === p.part));
      const lib = s && sheet.libSymbols[s.libId];
      if (lib) {
        const seen = new Set<string>(); // every unit's pins, once each
        return lib.pins.filter((x) => !seen.has(x.number) && !!seen.add(x.number)).map((x) => ({ number: x.number, name: x.name === "~" ? "" : x.name, net: z.netOfPin.get(`${p.part}.${x.number}`) }));
      }
    }
    return [];
  }, [p.part, z.project, z.netOfPin]);
  const pickPin = (pin: { number: string; name: string }) => {
    const q = pin.name || pin.number;
    setQuery(q);
    runFind(q, false);
    void client?.call("query.resolve", { target: `${p.part}.${pin.number}` }).then((r) => client.call("selection.set", { origin: "schematic", anchors: r.anchors, board: [] })).catch(() => undefined);
  };

  // The datasheet pane's view of the pages (D0135): outline a row's box, clicks in page points.
  const hooks: PdfHooks = useMemo(() => ({
    show(ref) {
      const v = viewerRef.current;
      if (!v || ref.page < 1 || ref.page > v.pagesCount) return;
      v.currentPageNumber = ref.page;
      if (!ref.w) return;
      // pdf.js 6 has convertToViewportPoint (no rectangle helper): the box's two corners.
      const pv = v.getPageView(ref.page - 1) as unknown as { div: HTMLElement; viewport: { viewBox: number[]; convertToViewportPoint(x: number, y: number): number[] } };
      const vb = pv.viewport.viewBox;
      const [x1, y1] = pv.viewport.convertToViewportPoint(ref.x + vb[0]!, vb[3]! - (ref.y + ref.h)) as [number, number];
      const [x2, y2] = pv.viewport.convertToViewportPoint(ref.x + ref.w + vb[0]!, vb[3]! - ref.y) as [number, number];
      box.current?.querySelectorAll(".ds-mark").forEach((e) => e.remove());
      const m = document.createElement("div");
      m.className = "ds-mark";
      Object.assign(m.style, { left: `${Math.min(x1, x2) - 3}px`, top: `${Math.min(y1, y2) - 3}px`, width: `${Math.abs(x2 - x1) + 6}px`, height: `${Math.abs(y2 - y1) + 6}px` });
      pv.div.appendChild(m);
      m.scrollIntoView({ block: "center", inline: "nearest" });
    },
    onPageClick(fn) {
      clickRef.current = fn;
      box.current?.classList.toggle("ds-picking", !!fn);
    },
  }), []);
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const on = (e: MouseEvent) => {
      const fn = clickRef.current, v = viewerRef.current;
      const pageEl = (e.target as HTMLElement).closest<HTMLElement>(".page[data-page-number]");
      if (!fn || !v || !pageEl) return;
      e.preventDefault();
      const n = Number(pageEl.dataset.pageNumber);
      const pv = v.getPageView(n - 1) as unknown as { viewport: { viewBox: number[]; convertToPdfPoint(x: number, y: number): number[] } };
      const r = pageEl.getBoundingClientRect();
      const [px, py] = pv.viewport.convertToPdfPoint(e.clientX - r.left - pageEl.clientLeft, e.clientY - r.top - pageEl.clientTop) as [number, number];
      const vb = pv.viewport.viewBox;
      fn(n, { x: Math.round((px - vb[0]!) * 100) / 100, y: Math.round((vb[3]! - py) * 100) / 100 });
    };
    el.addEventListener("click", on);
    return () => el.removeEventListener("click", on);
  }, []);
  const dsSource = useMemo(() => {
    const id = fileIdOf(p);
    return { ...(id ? { fileId: id } : {}), ...(p.url ? { url: p.url } : {}), ...(id && !/^(disk|folder):/.test(id) ? { bytes: () => readBytes(client, id), name: nameOf(p) } : {}) };
  }, [source, client]); // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <div className="wb pdf-panel" data-pages={pages} data-page={page}>
      <div className="wb-bar">
        <button onClick={() => go(page - 1)} disabled={page <= 1} title="Previous page">Previous</button>
        <form onSubmit={(e) => (e.preventDefault(), go(Number(pageText)))} className="wb-page">
          <input value={pageText} onChange={(e) => setPageText(e.target.value)} aria-label="Page" size={3} />
          <span className="muted">of {pages || "…"}</span>
        </form>
        <button onClick={() => go(page + 1)} disabled={page >= pages} title="Next page">Next</button>
        <span className="wb-sep" />
        <button onClick={() => zoom(-1)} title="Zoom out">Zoom out</button>
        <span className="muted wb-zoom" aria-label="Zoom">{Math.round(scale * 100)}%</span>
        <button onClick={() => zoom(1)} title="Zoom in">Zoom in</button>
        <button onClick={() => viewerRef.current && (viewerRef.current.currentScaleValue = "page-width")} title="Fit the page width">Fit width</button>
        <span className="wb-sep" />
        <form onSubmit={(e) => (e.preventDefault(), runFind(query, true))} className="wb-find">
          <input data-kept value={query} onChange={(e) => (setQuery(e.target.value), runFind(e.target.value, false))} placeholder="Find in PDF" aria-label="Find in PDF" />
          <button type="button" onClick={() => runFind(query, true, true)} title="Previous match">Previous match</button>
          <button type="submit" title="Next match">Next match</button>
          <span className="muted wb-matches" aria-live="polite">{matches}</span>
        </form>
        {p.url && (
          <a className="button" href={p.url} target="_blank" rel="noopener noreferrer" title="Open this address in your own web browser">Open in browser ↗</a>
        )}
        <span className="wb-sep" />
        <button className={`chip${tables ? " on" : ""}`} onClick={() => setTables(!tables)} disabled={!!error || !client} title="Read the pin table and electrical characteristics: make a symbol or a model from them">Datasheet tables</button>
      </div>
      <div className="wb-body">
        {pins.length > 0 && !error && (
          <nav className="pdf-pins" aria-label={`${p.part} pins`}>
            <div className="muted">{p.part} pins: click to find in the datasheet</div>
            {pins.map((x) => (
              <button key={x.number} onClick={() => pickPin(x)} title={`Find ${x.name || x.number} in the datasheet and select ${p.part}.${x.number} on the schematic`}>
                <span className="pin-num">{x.number}</span> {x.name} {x.net && <span className="muted">· {x.net}</span>}
              </button>
            ))}
          </nav>
        )}
        <div className="pdf-scroll">
          <div ref={box} className="pdf-container" tabIndex={0}>
            <div className="pdfViewer" />
          </div>
          {status && !error && <div className="wb-message" role="status">{status}</div>}
          {error && (
            // Can't load it here (no server and the site blocks direct downloads, or it's a web page): say why, and let the person open it (D0092; no automatic pop-up).
            <div className="wb-message error pdf-failed" role="alert">
              <p>
                <strong>Couldn't open this {p.url ? "address" : "file"} as a PDF here.</strong>
              </p>
              <p>{error}</p>
              {p.url && (
                <>
                  <p className="pdf-failed-url">{p.url}</p>
                  <p className="pdf-failed-actions">
                    <a className="button primary" href={p.url} target="_blank" rel="noopener noreferrer">Open in browser ↗</a>
                    {inDesktopApp() && <button onClick={() => openTab({ tab: "browser", url: p.url })} title="Show the address in Zhinü's browser tile (with its part bar)">Browser tile</button>}
                  </p>
                </>
              )}
            </div>
          )}
        </div>
        {tables && !error && <DatasheetPane source={dsSource} pdf={hooks} {...(p.part ? { part: p.part } : {})} />}
      </div>
    </div>
  );
}
