/**
 * The licence list (batch 39 n3, THIRD-PARTY-NOTICES ACTIONs): the texts in the repository's `licenses/`
 * folder, which a packaged app carries as `<resources>/licenses`. Served by the local server, so About in
 * both apps opens it with no network (D0009):
 *
 *   /api/licenses          the index (licenses/index.json) as JSON
 *   /api/licenses/page     the list as a plain page, each name linking to its text
 *   /api/licenses/<file>   one text, as text/plain
 *
 * Only the files the index names are served, so nothing else in the folder (or outside it) can be read.
 */
import { existsSync, readFileSync } from "node:fs";
import type { ServerResponse } from "node:http";
import { join, resolve } from "node:path";

export interface LicenceFile {
  file: string;
  title: string;
  covers: string;
  source: string;
}

export interface LicenceIndex {
  about: string;
  /** The Open CASCADE exception's one condition: a prominent "uses Open CASCADE Technology" line. */
  occt: string;
  files: LicenceFile[];
}

/** Where the licence texts are: $QIXI_LICENSES, then the packaged app's resources, then the source checkout. */
export function licensesDir(env: NodeJS.ProcessEnv = process.env): string | undefined {
  const resources = (process as { resourcesPath?: string }).resourcesPath;
  const candidates = env["QIXI_LICENSES"]
    ? [env["QIXI_LICENSES"]]
    : [...(resources ? [join(resources, "licenses")] : []), resolve(import.meta.dirname, "../../../licenses")];
  return candidates.find((d) => existsSync(join(d, "index.json")));
}

export function readLicenceIndex(dir: string | undefined = licensesDir()): LicenceIndex | undefined {
  if (!dir) return undefined;
  try {
    return JSON.parse(readFileSync(join(dir, "index.json"), "utf8")) as LicenceIndex;
  } catch {
    return undefined;
  }
}

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);

/** The list as a page of its own (light and dark from the system), with no outside resources. */
export function licencePage(index: LicenceIndex): string {
  const rows = index.files
    .map((f) => `<li><a href="/api/licenses/${encodeURIComponent(f.file)}">${esc(f.title)}</a><br><span>${esc(f.covers)}</span><br><small>From ${esc(f.source)}</small></li>`)
    .join("\n");
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>Qixi licences</title><style>
:root{color-scheme:light dark;font-family:system-ui,sans-serif;line-height:1.45}
body{max-width:46rem;margin:2rem auto;padding:0 1rem}li{margin:0 0 1rem}span,small{opacity:.8}
</style></head><body>
<h1>Third-party licences</h1>
<p><strong>${esc(index.occt)}</strong></p>
<p>${esc(index.about)}</p>
<ul>
${rows}
</ul>
</body></html>
`;
}

/** Answer /api/licenses…; false when the path isn't one of these. */
export function handleLicences(pathname: string, res: ServerResponse, dir: string | undefined = licensesDir()): boolean {
  if (pathname !== "/api/licenses" && !pathname.startsWith("/api/licenses/")) return false;
  const index = readLicenceIndex(dir);
  const notFound = () => {
    res.statusCode = 404;
    res.setHeader("content-type", "text/plain; charset=utf-8");
    res.end("Licence list not found in this build.\n");
    return true;
  };
  if (!index || !dir) return notFound();
  if (pathname === "/api/licenses" || pathname === "/api/licenses/") {
    res.setHeader("content-type", "application/json");
    res.end(JSON.stringify(index));
    return true;
  }
  if (pathname === "/api/licenses/page") {
    res.setHeader("content-type", "text/html; charset=utf-8");
    res.end(licencePage(index));
    return true;
  }
  let name: string;
  try {
    name = decodeURIComponent(pathname.slice("/api/licenses/".length));
  } catch {
    return notFound();
  }
  const entry = index.files.find((f) => f.file === name);
  if (!entry || !existsSync(join(dir, entry.file))) return notFound();
  res.setHeader("content-type", "text/plain; charset=utf-8");
  res.end(readFileSync(join(dir, entry.file)));
  return true;
}
