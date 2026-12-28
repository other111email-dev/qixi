/**
 * Qixi's own licence and source for About in both apps (Q0056): AGPL-3.0-or-later, and where this copy's source is,
 * which AGPL §13 asks of a program people use over a network. Served by the local server, so nothing is fetched:
 *
 *   /api/about            { licence, version, source, licenceText, notice } as JSON
 *   /api/about/license    LICENSE (the unmodified AGPL-3.0 text), as text/plain
 *   /api/about/notice     NOTICE.md (copyright, "your designs are yours", shipped content under CC0-1.0), as text/plain
 */
import { existsSync, readFileSync } from "node:fs";
import type { ServerResponse } from "node:http";
import { basename, join, resolve } from "node:path";

/** The public repository Qixi's releases come from: owner and name in this one place (Q0056; an owner rename changes only this). */
export const SOURCE_REPO = { owner: "other111email-dev", name: "qixi" } as const;

export const QIXI_LICENCE = "AGPL-3.0-or-later";

export interface QixiAbout {
  licence: typeof QIXI_LICENCE;
  /** The release's version (from RELEASE-NOTES.md at the top of a release copy); null when running from the internal source. */
  version: string | null;
  /** The source of exactly this copy: the repository at the release's tag, or the repository itself without a version. */
  source: string;
  licenceText: string;
  notice: string;
}

/** The source link for a version: the tag `v<version>` in the release repository. */
export function sourceUrl(version: string | null): string {
  const repo = `https://github.com/${SOURCE_REPO.owner}/${SOURCE_REPO.name}`;
  return version ? `${repo}/tree/v${encodeURIComponent(version)}` : repo;
}

/** Where Qixi's files are: the source checkout or the installed tree (resources/app/qixi); both have LICENSE at the top. */
export const qixiRoot = (): string => resolve(import.meta.dirname, "../../..");

/**
 * The version of a release copy: the first `## <version>` heading of its RELEASE-NOTES.md, the same rule as
 * scripts/build-setup.sh. The internal repository has no RELEASE-NOTES.md at its top (it's in release/overlay/), so
 * running from source says no version rather than a release's.
 */
export function releaseVersion(root: string = qixiRoot()): string | null {
  try {
    const m = /^## ([0-9][0-9A-Za-z.+-]*)/m.exec(readFileSync(join(root, "RELEASE-NOTES.md"), "utf8"));
    return m ? m[1]! : null;
  } catch {
    return null;
  }
}

/** The version in words for a report: the release, else the commit an installed server was built from (server-setup.sh names its folder by day, time and commit). */
export function versionWords(version: string | null, root: string = qixiRoot()): string {
  if (version) return version;
  const m = /^(\d{4})(\d\d)(\d\d)-\d{6}(?:-([0-9a-f]{7,40}))?$/.exec(basename(root));
  return m ? `no release: ${m[4] ? `commit ${m[4]}, ` : ""}installed ${m[1]}-${m[2]}-${m[3]}` : "from source, no release version";
}

export function qixiAbout(root: string = qixiRoot()): QixiAbout {
  const version = releaseVersion(root);
  return { licence: QIXI_LICENCE, version, source: sourceUrl(version), licenceText: "/api/about/license", notice: "/api/about/notice" };
}

/** Answer /api/about…; false when the path isn't one of these. */
export function handleAbout(pathname: string, res: ServerResponse, root: string = qixiRoot()): boolean {
  if (pathname !== "/api/about" && !pathname.startsWith("/api/about/")) return false;
  const text = (file: string) => {
    const p = join(root, file);
    if (!existsSync(p)) {
      res.statusCode = 404;
      res.setHeader("content-type", "text/plain; charset=utf-8");
      res.end(`${file} not found in this build.\n`);
      return true;
    }
    res.setHeader("content-type", "text/plain; charset=utf-8");
    res.end(readFileSync(p));
    return true;
  };
  if (pathname === "/api/about" || pathname === "/api/about/") {
    res.setHeader("content-type", "application/json");
    res.end(JSON.stringify(qixiAbout(root)));
    return true;
  }
  if (pathname === "/api/about/license") return text("LICENSE");
  if (pathname === "/api/about/notice") return text("NOTICE.md");
  res.statusCode = 404;
  res.end("not found");
  return true;
}
