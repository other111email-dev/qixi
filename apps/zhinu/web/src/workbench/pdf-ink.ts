/**
 * Ink on a PDF (D0107): each page is a place of its own, in CSS px of the page
 * at 100 % zoom from its top-left corner, so ink stays on the words it was
 * drawn over when the PDF scrolls or zooms. Pages come from pdf.js's viewer
 * (`.page[data-page-number]`); their text layer gives the words under the ink.
 */
import type { InkSpace } from "@zhinu/core";
import { type DrawTarget, wordsUnder } from "@qixi/workbench";

type Pdf = Extract<InkSpace, { type: "pdf" }>;

export function pdfTarget(o: { id: string; doc: string; name: string; container: () => HTMLElement | null | undefined; scale: () => number }): DrawTarget {
  const pages = () => [...(o.container()?.querySelectorAll<HTMLElement>(".page[data-page-number]") ?? [])];
  const pageEl = (n: number) => o.container()?.querySelector<HTMLElement>(`.page[data-page-number="${n}"]`) ?? undefined;
  /** The page's paper (inside its border), in screen px. */
  const paper = (e: HTMLElement) => {
    const r = e.getBoundingClientRect();
    return new DOMRect(r.left + e.clientLeft, r.top + e.clientTop, e.clientWidth || r.width, e.clientHeight || r.height);
  };
  const space = (n: number): Pdf => ({ type: "pdf", doc: o.doc, name: o.name, page: n });
  const k = () => o.scale() || 1;
  return {
    id: o.id,
    el: o.container,
    spaceAt(x, y) {
      for (const e of pages()) {
        const r = paper(e);
        if (x >= r.left && x <= r.right && y >= r.top && y <= r.bottom) return space(Number(e.dataset.pageNumber));
      }
      return undefined;
    },
    spaces() {
      const box = o.container()?.getBoundingClientRect();
      if (!box) return [];
      return pages()
        .filter((e) => {
          const r = paper(e);
          return r.bottom > box.top && r.top < box.bottom && r.right > box.left && r.left < box.right;
        })
        .map((e) => space(Number(e.dataset.pageNumber)));
    },
    toSpace(s, x, y) {
      const e = pageEl((s as Pdf).page);
      const r = e ? paper(e) : new DOMRect();
      return { x: (x - r.left) / k(), y: (y - r.top) / k() };
    },
    toClient(s, p) {
      const e = pageEl((s as Pdf).page);
      if (!e) return undefined;
      const r = paper(e);
      return { x: r.left + p.x * k(), y: r.top + p.y * k() };
    },
    pxPerUnit: () => k(),
    clip(s) {
      const e = pageEl((s as Pdf).page);
      return e ? paper(e) : undefined;
    },
    name: (s) => `page ${(s as Pdf).page} of ${o.name}`,
    info(s) {
      const n = (s as Pdf).page, e = pageEl(n);
      const r = e && paper(e);
      return {
        name: `page ${n} of ${o.name}`,
        ...(r ? { size: { w: r.width / k(), h: r.height / k() } } : {}),
        ...(e && r ? { wordsIn: (b) => wordsUnder(e.querySelector(".textLayer") ?? e, { left: r.left + b.min.x * k(), top: r.top + b.min.y * k(), right: r.left + b.max.x * k(), bottom: r.top + b.max.y * k() }) } : {}),
      };
    },
  };
}
