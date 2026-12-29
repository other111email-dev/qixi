/**
 * The knowledge base in a page's address (Qixi Q0112). On a server with several, a page is under `/k/<id>/`; everywhere
 * else (a laptop, the desktop app, a server with one) there is no such part and nothing changes.
 *
 * Every address of a knowledge base's own data that a page asks for (`/rpc`, `/api/…`, `/kb-file/…`) and every page of
 * either app it opens goes through `kbAddress`. A forgotten one is refused by the server, never answered by another
 * knowledge base; tests/portability/kb-address.test.ts finds it before that. Program files (`/assets/…`, `/pdfjs/…`, the icon) are the
 * same for all and stay at the root, as does `/sign-in`.
 */
export const KB_ID = /^[a-z0-9]{1,32}$/;
const KB_PREFIX = /^\/k\/([a-z0-9]{1,32})(?=\/|$)/;

/** The knowledge base a path names, and the path without it; undefined for one that names none. */
export function kbOfPath(pathname: string): { id: string; prefix: string; rest: string } | undefined {
  const m = KB_PREFIX.exec(pathname);
  return m ? { id: m[1]!, prefix: m[0], rest: pathname.slice(m[0].length) } : undefined;
}

/** `/k/<id>` of the page this runs in, or "" where there is one knowledge base. */
export function kbPrefix(pathname = (globalThis as { location?: { pathname?: string } }).location?.pathname ?? ""): string {
  return kbOfPath(pathname)?.prefix ?? "";
}

/** An address on this server, in the knowledge base of the page this runs in. `path` begins with "/". */
export const kbAddress = (path: string): string => kbPrefix() + path;

/** A browser window's name, so that opening Zhinü from one knowledge base doesn't take over the window of another. */
export const kbWindow = (name: string): string => name + kbPrefix().replaceAll("/", "-");
