/**
 * Qixi's own licence and source for About (Q0056): LICENSE is the unmodified AGPL-3.0, NOTICE.md says
 * AGPL-3.0-or-later and "your designs are yours", every package says the same SPDX id, and the local server
 * serves the licence, the notice and the source link at the release's tag, with nothing fetched.
 */
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import type { ServerResponse } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { handleAbout, qixiAbout, qixiRoot, releaseVersion, SOURCE_REPO, sourceUrl, versionWords } from "./about.ts";

const ROOT = qixiRoot();
/** sha256 of https://www.gnu.org/licenses/agpl-3.0.txt as downloaded 2026-12-22 (batch 42 l1). */
const AGPL_SHA256 = "0d96a4ff68ad6d4b6f1f30f713b18d5184912ba8dd389f86aa7710db079abcb0";

function fakeRes() {
  const r = { statusCode: 200, headers: {} as Record<string, string>, body: "", setHeader(k: string, v: string) { r.headers[k] = v; }, end(b?: string | Buffer) { r.body = b === undefined ? "" : String(b); } };
  return r;
}
const get = (path: string, root = ROOT) => {
  const r = fakeRes();
  const handled = handleAbout(path, r as unknown as ServerResponse, root);
  return { handled, ...r };
};

const tmp = mkdtempSync(join(tmpdir(), "qixi-about-"));
afterAll(() => rmSync(tmp, { recursive: true, force: true }));

describe("Qixi's licence files (Q0056)", () => {
  it("LICENSE is the unmodified AGPL-3.0 text", () => {
    const t = readFileSync(join(ROOT, "LICENSE"));
    expect(t.toString("utf8")).toMatch(/^\s+GNU AFFERO GENERAL PUBLIC LICENSE\n\s+Version 3, 19 November 2007\n/);
    expect(createHash("sha256").update(t).digest("hex")).toBe(AGPL_SHA256);
  });

  it("NOTICE.md says AGPL-3.0-or-later, your designs are yours, and shipped content under CC0-1.0", () => {
    const n = readFileSync(join(ROOT, "NOTICE.md"), "utf8");
    expect(n).toMatch(/^Copyright \(C\) 2026 Ben </m);
    expect(n).toContain("either version 3 of the License, or");
    expect(n).toContain("(at your option) any later version.");
    expect(n).toMatch(/Your designs are yours/);
    expect(n).toMatch(/CC0-1\.0/);
    expect(n).toMatch(/THIRD-PARTY-NOTICES/);
  });

  it("every package.json in the workspace says AGPL-3.0-or-later", () => {
    const files = execFileSync("git", ["ls-files", "*package.json"], { cwd: ROOT, encoding: "utf8" }).trim().split("\n");
    expect(files.length).toBeGreaterThanOrEqual(20);
    for (const f of files) expect((JSON.parse(readFileSync(join(ROOT, f), "utf8")) as { license?: string }).license, f).toBe("AGPL-3.0-or-later");
  });
});

it("a report's version: the release, else what an installed server was built from", () => {
  expect(versionWords("0.2.0-beta.2", "/opt/qixi/releases/20261226-031900-1234567890")).toBe("0.2.0-beta.2");
  expect(versionWords(null, "/opt/qixi/releases/20261226-031900-1234567890")).toBe("no release: commit 1234567890, installed 2026-12-26");
  expect(versionWords(null, "/opt/qixi/releases/20261226-031900")).toBe("no release: installed 2026-12-26");
  expect(versionWords(null, "/home/me/qixi")).toBe("from source, no release version");
});

describe("the source link", () => {
  it("is the release repository at the version's tag, from the one constant", () => {
    const repo = `https://github.com/${SOURCE_REPO.owner}/${SOURCE_REPO.name}`;
    expect(sourceUrl("0.2.0-beta.1")).toBe(`${repo}/tree/v0.2.0-beta.1`);
    expect(sourceUrl(null)).toBe(repo);
  });

  it("takes the version from a release copy's RELEASE-NOTES.md, as build-setup.sh does", () => {
    writeFileSync(join(tmp, "RELEASE-NOTES.md"), "# Release notes\n\n## 0.2.0-beta.1 (2026-12-22)\n\ntext\n\n## 0.1.0-alpha.1\n");
    expect(releaseVersion(tmp)).toBe("0.2.0-beta.1");
    expect(qixiAbout(tmp).source).toMatch(/\/tree\/v0\.2\.0-beta\.1$/);
    // From the internal source there's no RELEASE-NOTES.md at the top: no release's version is claimed.
    expect(releaseVersion(join(tmp, "nowhere"))).toBeNull();
  });
});

describe("/api/about from the local server", () => {
  it("serves the summary, the licence and the notice", () => {
    const a = get("/api/about");
    expect(a.handled).toBe(true);
    const j = JSON.parse(a.body) as ReturnType<typeof qixiAbout>;
    expect(j.licence).toBe("AGPL-3.0-or-later");
    expect(j.source.startsWith("https://github.com/")).toBe(true);
    const lic = get(j.licenceText);
    expect(lic.headers["content-type"]).toMatch(/text\/plain/);
    expect(lic.body).toContain("GNU AFFERO GENERAL PUBLIC LICENSE");
    expect(get(j.notice).body).toMatch(/Your designs are yours/);
  });

  it("serves nothing else", () => {
    expect(get("/api/about/../package.json").statusCode).toBe(404);
    expect(get("/api/about/LICENSE").statusCode).toBe(404);
    expect(get("/api/aboutX").handled).toBe(false);
    expect(get("/api/licenses").handled).toBe(false);
    expect(get("/api/about/license", join(tmp, "nowhere")).statusCode).toBe(404);
  });
});
