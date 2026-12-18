/**
 * Web pages and product links without a browser tile (D0146, superseding D0092
 * point 2 for the web). In the desktop app the browser tile shows pages
 * (Electron <webview>); when Zhinü itself runs in a browser (PC or phone)
 * there is no tile: a page opens in a new tab of the person's own browser, and
 * a product link (Digi-Key / Mouser / LCSC) goes to the Parts panel with its
 * part bar ("Add 296-1234-ND to R5"), whether it was pasted, shared to the
 * installed app (Android share target) or opened by an agent.
 *
 * The part bar is shared: the desktop tile shows it over a product page, the
 * Parts panel over a pasted or shared link.
 */
import { DISTRIBUTOR_NAMES, findProductLink, type ProductLink, productFieldCommands, productFields, productWhy, recognizeProductUrl } from "@zhinu/core";
import { useMemo } from "react";
import { useZhinu } from "../context.tsx";
import { useInspected } from "../inspect.ts";
import { inDesktopApp, type OpenTab, openTab, SEARCHES } from "./tabs.ts";

const toast = (text: string) => window.dispatchEvent(new CustomEvent("zhinu-toast", { detail: text }));
const looksPdf = (url: string) => /\.pdf($|[?#])/i.test(url);

/** A web page: the browser tile in the desktop app, a new tab of the person's own browser on the web. */
export function openWebPage(url: string) {
  if (inDesktopApp()) return openTab({ tab: "browser", url });
  window.open(url, "_blank", "noopener,noreferrer");
}

/**
 * On the web, where a "browser" tab request goes instead (D0146): a product link (or none) to the
 * Parts panel, a PDF to the PDF tab, any other page to a note with Open ↗ (never an automatic
 * pop-up: the request may come from an agent). In the desktop app, unchanged.
 */
export function webInstead(req: OpenTab): OpenTab | { webPage: string } {
  if (req.tab !== "browser" || inDesktopApp()) return req;
  const url = req.url;
  if (!url || recognizeProductUrl(url)) return { tab: "table", table: "search", ...(url ? { link: url } : {}), ...(req.by ? { by: req.by } : {}) };
  if (looksPdf(url)) return { tab: "pdf", url, ...(req.title ? { title: req.title } : {}) };
  return { webPage: url };
}

/** A product link found in pasted or shared text, as an address. */
export const productLinkIn = (text: string): string | undefined => findProductLink(text)?.url;

/** On a product page: put its part numbers on the selected part, as one undoable command with the page as provenance (D0104). */
export function PartBar({ link }: { link: ProductLink }) {
  const z = useZhinu();
  const subject = useInspected();
  const fields = productFields(link);
  const sym = useMemo(() => {
    if (subject?.type !== "symbol" || !z.project) return undefined;
    for (const sheet of Object.values(z.project.sheets)) {
      const s = sheet.symbols.find((x) => x.uuid === subject.id);
      if (s) return s;
    }
    return undefined;
  }, [subject, z.project]);
  const what = fields.map((f) => f.value).join(" and ");
  const ref = sym?.fields["Reference"] ?? "?";
  const already = !!sym && fields.every((f) => sym.fields[f.name] === f.value);
  const add = () => {
    if (!sym) return;
    const done = `${ref}: ${fields.map((f) => `${f.name} = ${f.value}`).join(", ")}`;
    (z.src.client ? z.src.client.call("dispatch", { commands: productFieldCommands(link, sym.uuid) as never, why: productWhy(link) }) : Promise.reject(new Error("Setting fields needs the Qixi server")))
      .then(() => toast(done), (e: Error) => toast(e.message));
  };
  return (
    <div className="browser-partbar" role="region" aria-label="Part on this page" data-distributor={link.distributor}>
      <span className="muted">{DISTRIBUTOR_NAMES[link.distributor]} part:</span> <strong>{what}</strong>
      <span className="muted"> → {fields.map((f) => f.name).join(", ")}</span>
      {sym ? (
        <button className="primary" onClick={add} disabled={already} title={already ? `${ref} already has ${what}` : `Set ${fields.map((f) => f.name).join(" and ")} on ${ref} (undoable)`}>
          {already ? `${ref} has it` : `Add ${what} to ${ref}`}
        </button>
      ) : (
        <span className="muted">Select a part on the schematic to add it.</span>
      )}
    </div>
  );
}

/** A pasted or shared product link in the Parts panel: its part bar and Open ↗ (D0146). */
export function LinkBar({ url, onClose }: { url: string; onClose(): void }) {
  const link = useMemo(() => recognizeProductUrl(url), [url]);
  return (
    <div className="parts-link" data-url={url}>
      {link ? <PartBar link={link} /> : <span className="muted">Not a Digi-Key, Mouser or LCSC product page.</span>}
      <span className="parts-link-actions">
        <a className="mini" href={url} target={inDesktopApp() ? undefined : "_blank"} rel="noopener noreferrer" onClick={(e) => inDesktopApp() && (e.preventDefault(), openWebPage(url))} title={url}>Open ↗</a>
        <button className="mini" onClick={onClose} aria-label="Close the link" title="Close">✕</button>
      </span>
    </div>
  );
}

/** Search the distributors' own sites for what's typed: the browser tile in the desktop app, the person's own browser on the web. */
export function ShopLinks({ query }: { query: string }) {
  const q = query.trim();
  return (
    <span className="parts-shops" role="group" aria-label="Search at a distributor's site">
      {SEARCHES.map((s) => {
        const url = q ? s.url(q) : s.home;
        return (
          <a key={s.name} className="mini" href={url} target={inDesktopApp() ? undefined : "_blank"} rel="noopener noreferrer" onClick={(e) => inDesktopApp() && (e.preventDefault(), openWebPage(url))} title={q ? `Search ${s.name}'s site for “${q}”` : `Open ${s.home}`}>
            {s.name} ↗
          </a>
        );
      })}
    </span>
  );
}
