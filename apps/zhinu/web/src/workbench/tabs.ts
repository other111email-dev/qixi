/**
 * Opening workbench tabs (PLAN §5.9, D0088): PDF, browser, table, plot. A
 * tab is asked for with a "zhinu-tab" window event (from the explorer, the
 * header, a datasheet link, a dropped file, or an agent's view.openTab); the
 * dock (App.tsx) opens it as its own window (D0079).
 */
import { findProductLink, plottable, type SessionClient, type TabRequest, tabForFile } from "@zhinu/core";
import { fromBase64 } from "../board/open-files.ts";

/** A tab request as the page holds it: `fileId` is an explorer file id ("disk:design:x.pdf", "folder:…", "local:…"). */
export type OpenTab = TabRequest & { fileId?: string; /** Plot: a datasheet's figure, by its part and title (Qixi Q0597); a second click brings its window forward. */ curve?: string; by?: string; /** Plot: a live scope view (D0465), frames from lab.frame. */ live?: { id: string; name: string; channels: { channel: number; net?: string }[] }; /** Plot: follows the session's live run (D0530). */ follow?: true; /** Parts panel (web, D0146): a pasted or shared product link, shown with its part bar. */ link?: string; /** Plot: the signals its first view shows, a strip each, where the file has no view of its own yet (a run's ticked outputs, batch 45). */ show?: string[]; /** Plot: whose curves these are ("cell:test"): the next Run's take this window's place. */ follows?: string; /** Plot: more files shown with `fileId` as one family (the Simulation window's Plot all, batch 31 f12, D0504): each a source of the window. */ family?: string[]; /** Plot: bumped when the window switches to another run or capture (batch 26 d12), so it starts afresh. */ v?: number };

/** Dropped / chosen files' contents, by "local:<n>" id (they aren't on the server). */
const local = new Map<string, Uint8Array>();
let seq = 0;

export function openTab(req: OpenTab) {
  window.dispatchEvent(new CustomEvent<OpenTab>("zhinu-tab", { detail: req }));
}

/**
 * A datasheet the person clicked (D0092, replacing D0090): the PDF tab on
 * every platform (desktop app, Zhinü in a PC browser, phone). A web address is
 * downloaded there (web.fetchPdf, else directly); if that fails, the tab says
 * why and offers Open in browser ↗, never an automatic pop-up.
 */
export function openDatasheet(target: OpenTab) {
  openTab({ ...target, tab: "pdf" });
}

/**
 * A product link pasted outside a text field (e.g. on the schematic) opens
 * with its part bar: in the browser tile in the desktop app, in the Parts
 * panel on the web (D0092, D0146; the tab handler reroutes). Other pastes are
 * left alone.
 */
export function pasteProductLink(e: ClipboardEvent) {
  if (e.defaultPrevented) return;
  const t = e.target as HTMLElement | null;
  if (t?.closest?.("input, textarea, select, [contenteditable]")) return;
  const link = findProductLink(e.clipboardData?.getData("text") ?? "");
  if (!link) return;
  e.preventDefault();
  openTab({ tab: "browser", url: link.url });
}

/**
 * A link shared to the installed app (Android Web Share Target: the manifest's
 * share_target sends `?share-url=…&share-text=…&share-title=…`). Returns the
 * product link, if it is one, and removes the parameters from the address.
 */
export function takeSharedLink(): string | undefined {
  const q = new URLSearchParams(location.search);
  const keys = ["share-url", "share-text", "share-title"];
  if (!keys.some((k) => q.has(k))) return undefined;
  const text = keys.map((k) => q.get(k) ?? "").join(" ");
  for (const k of keys) q.delete(k);
  history.replaceState(history.state, "", `${location.pathname}${q.size ? `?${q}` : ""}${location.hash}`);
  // A product page gets its part bar (the Parts panel on the web, D0146); any other shared address opens too.
  return findProductLink(text)?.url ?? text.match(/https?:\/\/\S+/)?.[0];
}

/** A file from this device (dropped or chosen) in the tab its type opens in; false if it isn't one of those. */
export async function openLocalFile(file: File): Promise<boolean> {
  const bytes = new Uint8Array(await file.arrayBuffer());
  // Other JSON opens as a plot only when it holds plot data (not settings files like kb.json).
  const tab = tabForFile(file.name) ?? (/\.json$/i.test(file.name) && plottable(new TextDecoder().decode(bytes)) ? "plot" : undefined);
  if (!tab) return false;
  const id = `local:${++seq}:${file.name}`;
  local.set(id, bytes);
  openTab({ tab, fileId: id, title: file.name });
  return true;
}

/** The explorer id of a request's file: a design-folder path becomes "disk:design:<path>". */
export const fileIdOf = (r: OpenTab): string | undefined => r.fileId ?? (r.kbFile ? `disk:workspace:${r.kbFile}` : r.file ? `disk:design:${r.file}` : undefined);

/** Where a tab's file lives, as a short name for its title. */
export const nameOf = (r: OpenTab): string => {
  const id = fileIdOf(r);
  if (id) return id.split(/[/:]/).pop()!;
  if (r.url) {
    try {
      const u = new URL(r.url);
      return u.pathname.split("/").filter(Boolean).pop() ?? u.host;
    } catch {
      return r.url;
    }
  }
  return "";
};

/** exports/bom.csv is the design's own BOM: shown live (and editable) rather than as the file. */
export const isDesignBom = (fileId?: string) => !!fileId && /^disk:design:exports\/bom\.csv$/.test(fileId);

/** One tab per table: the design's BOM / parts share one (they switch inside it), a file one each, a datasheet one per part. */
export function tableKeyOf(r: OpenTab): string {
  switch (r.table) {
    case "bom":
      return r.cell ? `bom:${r.cell}` : "design";
    case "parts":
      return "design";
    case "datasheet-pins":
    case "datasheet-chars":
      return `${r.table}:${r.mpn ?? ""}`;
    case "op":
      return `op:${r.kbFile ?? r.run ?? "latest"}`;
    case "readings":
      return `readings:${r.query ?? ""}`;
    case "data":
      return `data:${r.title ?? r.rows?.title ?? ""}`;
    // One Netlist window (batch 35 n2, D0517): the Interconnect table is its connector grouping.
    case "nets":
    case "interconnect":
      return "nets";
    case undefined: {
      const f = fileIdOf(r);
      return isDesignBom(f) ? "design" : `file:${f ?? r.url ?? ""}`;
    }
    default:
      return r.table;
  }
}

/** One window per file / url; the browser is one window that navigates; every table is a tab of the table viewer window (D0141). */
export function panelIdOf(r: OpenTab): string {
  if (r.tab === "browser") return "browser";
  if (r.tab === "table") return `table:${tableKeyOf(r)}`;
  // A simulation run's plot: one tab per run and plot (D0123).
  if (r.tab === "plot" && r.run) return `plot:run:${r.run}:${r.plot ?? 0}`;
  // A scope's live view: one window per scope, so Live again brings it forward (batch 26 G review).
  if (r.tab === "plot" && r.live) return `plot:live:${r.live.id}`;
  if (r.tab === "plot" && r.curve) return `plot:curve:${r.curve}`;
  if (r.tab === "plot" && r.follow) return "plot:follow";
  const id = fileIdOf(r) ?? r.url;
  return id ? `${r.tab}:${id}` : `${r.tab}:${Date.now().toString(36)}`;
}

/** A file's bytes: from this device, the design's folders, or an opened folder (via the session server). */
export async function readBytes(client: SessionClient | undefined, fileId: string): Promise<Uint8Array> {
  const mine = local.get(fileId);
  if (mine) return mine;
  if (!client) throw new Error("Opening the cell's files needs the Qixi server");
  if (fileId.startsWith("folder:")) {
    const rest = fileId.slice("folder:".length);
    const i = rest.indexOf(":");
    return fromBase64((await client.call("folder.readBytes", { dir: decodeURIComponent(rest.slice(0, i)), path: rest.slice(i + 1) })).base64);
  }
  const m = fileId.match(/^disk:(design|source|workspace):(.+)$/);
  if (!m) throw new Error(`Can't open ${fileId} here`);
  return fromBase64((await client.call("files.readBytes", { root: m[1] as "design" | "source" | "workspace", path: m[2]! })).base64);
}

export async function readText(client: SessionClient | undefined, fileId: string): Promise<string> {
  return new TextDecoder().decode(await readBytes(client, fileId));
}

/**
 * A PDF from the web. With the Qixi server, it downloads it (pages can't
 * read other sites); without one (or with one too old to know how), the
 * browser tries directly, which works only for sites that allow it (CORS).
 */
export async function fetchPdf(client: SessionClient | undefined, url: string): Promise<Uint8Array> {
  let stale = false;
  if (client) {
    try {
      return fromBase64((await client.call("web.fetchPdf", { url })).base64);
    } catch (e) {
      // A server started before web.fetchPdf existed (the page reloads on code changes, the server doesn't): try directly.
      if (!/Unknown method/.test((e as Error).message)) throw e;
      stale = true;
    }
  }
  const res = await fetch(url).catch(() => {
    throw new Error(stale
      ? "The Qixi server is older than this page and can't download files yet: restart it. Meanwhile, open the PDF in your browser."
      : "This site doesn't let web pages download its files, and there's no Qixi server to do it. Open it in your browser instead.");
  });
  if (!res.ok) throw new Error(`${new URL(url).host} answered ${res.status}`);
  const bytes = new Uint8Array(await res.arrayBuffer());
  if (!new TextDecoder().decode(bytes.subarray(0, 1024)).includes("%PDF-")) throw new Error(`${new URL(url).host} sent a web page, not a PDF`);
  return bytes;
}

/** Running inside the desktop app (Electron), where the browser tile is a real embedded browser (D0088); elsewhere there is no browser tile (D0146). */
export const inDesktopApp = () => /\bElectron\//.test(navigator.userAgent);

/** Search pages at the distributors, for the browser tab's quick links. */
export const SEARCHES: { name: string; home: string; url: (q: string) => string }[] = [
  { name: "Digi-Key", home: "https://www.digikey.com/", url: (q) => `https://www.digikey.com/en/products/result?keywords=${encodeURIComponent(q)}` },
  { name: "Mouser", home: "https://www.mouser.com/", url: (q) => `https://www.mouser.com/c/?q=${encodeURIComponent(q)}` },
  { name: "LCSC", home: "https://www.lcsc.com/", url: (q) => `https://www.lcsc.com/search?q=${encodeURIComponent(q)}` },
];
