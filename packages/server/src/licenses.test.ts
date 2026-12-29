/**
 * The licence list (batch 39 n3): every licence file THIRD-PARTY-NOTICES names is in `licenses/` and in its
 * index, every indexed text is there, and the local server serves the list, the page and each text, nothing else.
 */
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import type { ServerResponse } from "node:http";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { handleLicences, licencePage, licensesDir, readLicenceIndex } from "./licenses.ts";

const REPO = resolve(import.meta.dirname, "../../..");
const DIR = join(REPO, "licenses");
/** The notices: in the internal repo under release/overlay/, at the top of the release copy. */
const NOTICES = [join(REPO, "release/overlay/THIRD-PARTY-NOTICES.md"), join(REPO, "THIRD-PARTY-NOTICES.md")].find((f) => existsSync(f))!;

/** Qixi's own NOTICE.md (Q0056) names the CC0-1.0 text for its shipped content. */
const OWN_NOTICE = join(REPO, "NOTICE.md");

/** Every `licenses/<file>` the notices (THIRD-PARTY-NOTICES and Qixi's own NOTICE.md) mention. */
const named = () => [...new Set([NOTICES, OWN_NOTICE].flatMap((f) => [...readFileSync(f, "utf8").matchAll(/licenses\/([A-Za-z0-9._-]+\.(?:txt|md|json))/g)].map((m) => m[1]!)))];

/** A ServerResponse stand-in that keeps what was written. */
function fakeRes() {
  const r = { statusCode: 200, headers: {} as Record<string, string>, body: "", setHeader(k: string, v: string) { r.headers[k] = v; }, end(b?: string | Buffer) { r.body = b === undefined ? "" : String(b); } };
  return r;
}
const get = (path: string) => {
  const r = fakeRes();
  const handled = handleLicences(path, r as unknown as ServerResponse, DIR);
  return { handled, ...r };
};

describe("licenses/ and THIRD-PARTY-NOTICES", () => {
  it("every licence file the notices name is in licenses/ and in its index", () => {
    const index = readLicenceIndex(DIR)!;
    const files = named().filter((f) => f !== "index.json");
    expect(files.length).toBeGreaterThanOrEqual(8);
    for (const f of files) {
      expect(existsSync(join(DIR, f)), `licenses/${f} (named in the notices)`).toBe(true);
      expect(index.files.map((x) => x.file), `licenses/index.json lists ${f}`).toContain(f);
    }
  });

  it("every indexed text is there and not empty, the folder holds nothing unlisted, and each says where it came from", () => {
    const index = readLicenceIndex(DIR)!;
    for (const f of index.files) {
      expect(statSync(join(DIR, f.file)).size, f.file).toBeGreaterThan(200);
      expect(f.title && f.covers && f.source, f.file).toBeTruthy();
    }
    expect(readdirSync(DIR).sort()).toEqual([...index.files.map((f) => f.file), "index.json"].sort());
    expect(named().filter((f) => f !== "index.json").sort()).toEqual(index.files.map((f) => f.file).sort());
  });

  it("the texts the ACTIONs ask for say what they are", () => {
    const t = (f: string) => readFileSync(join(DIR, f), "utf8");
    expect(t("OCCT_LGPL_EXCEPTION.txt")).toMatch(/Open CASCADE exception/);
    expect(t("LGPL-2.1.txt")).toMatch(/GNU LESSER GENERAL PUBLIC LICENSE\s+Version 2\.1/);
    expect(t("KaTeX-fonts-OFL-1.1.txt")).toMatch(/Design Science, Inc\.[\s\S]*Khan Academy[\s\S]*SIL OPEN FONT LICENSE Version 1\.1/);
    expect(t("Pyodide-MPL-2.0.txt")).toMatch(/Mozilla Public License Version 2\.0/);
    expect(t("CPython-LICENSE.txt")).toMatch(/PYTHON SOFTWARE FOUNDATION LICENSE VERSION 2/);
    expect(t("Emscripten-LICENSE.txt")).toMatch(/University of Illinois\/NCSA/);
    expect(t("GF180MCU-Apache-2.0.txt")).toMatch(/^GF180MCU layer numbers and design rules: Copyright 2022 GlobalFoundries PDK Authors, Apache-2\.0\.[\s\S]*Apache License\s+Version 2\.0/);
    expect(t("Espressif-Apache-2.0.txt")).toMatch(/esp32_rev300_rom\.elf[\s\S]*Espressif Systems \(Shanghai\) Co\. Ltd\.[\s\S]*Apache License\s+Version 2\.0/);
    expect(t("ESP32-program-parts.txt")).toMatch(/esp32-blink\.bin[\s\S]*Amazon\.com, Inc\.[\s\S]*Tensilica Inc\.[\s\S]*Matthew Conte[\s\S]*newlib/);
    expect(t("Rust-standard-library.txt")).toMatch(/The Rust Project Contributors[\s\S]*hashbrown 0\.17\.1[\s\S]*dlmalloc 0\.2\.14[\s\S]*libm[\s\S]*UNICODE LICENSE V3/);
    expect(t("ngspice-COPYING.txt")).toMatch(/ngspice license/);
    expect(t("GPL-3.0.txt")).toMatch(/GNU GENERAL PUBLIC LICENSE\s+Version 3, 29 June 2007/);
    expect(t("GCC-runtime-library-exception-3.1.txt")).toMatch(/GCC RUNTIME LIBRARY EXCEPTION\s+Version 3\.1/);
    expect(t("CC0-1.0.txt")).toMatch(/^Creative Commons Legal Code\n\nCC0 1\.0 Universal\n/);
    expect(readLicenceIndex(DIR)!.occt).toMatch(/^Qixi uses Open CASCADE Technology \(OCCT\)/);
  });

  it("the notices mark the n3 ACTIONs done", () => {
    const s = readFileSync(NOTICES, "utf8");
    // 4 since batch 42: the TLV733P datasheet line left with fixtures/hub (not in the release).
    expect(s.match(/\*\*Done\*\* \(batch 39 n3\)/g)?.length).toBeGreaterThanOrEqual(4);
  });
});

describe("the licence list from the local server", () => {
  it("finds the source checkout's folder", () => {
    expect(licensesDir({})).toBe(DIR);
    expect(licensesDir({ QIXI_LICENSES: "/nowhere" })).toBeUndefined();
  });

  it("serves the index, the page and each listed text", () => {
    const list = get("/api/licenses");
    expect(list.handled).toBe(true);
    expect(JSON.parse(list.body).files.length).toBe(readLicenceIndex(DIR)!.files.length);
    const page = get("/api/licenses/page");
    expect(page.headers["content-type"]).toMatch(/text\/html/);
    expect(page.body).toContain("Qixi uses Open CASCADE Technology (OCCT)");
    expect(page.body).toContain('href="./OCCT_LGPL_EXCEPTION.txt"');
    expect(page.body).not.toMatch(/https?:\/\/[^"]*\.(css|js)\b/); // nothing fetched from outside
    const text = get("/api/licenses/OCCT_LGPL_EXCEPTION.txt");
    expect(text.headers["content-type"]).toMatch(/text\/plain/);
    expect(text.body).toMatch(/Open CASCADE exception/);
  });

  it("serves nothing else: unlisted names, paths out of the folder, other API paths", () => {
    expect(get("/api/licenses/index.json").statusCode).toBe(404);
    expect(get("/api/licenses/..%2Fpackage.json").statusCode).toBe(404);
    expect(get("/api/licenses/%E0%A4%A").statusCode).toBe(404);
    expect(get("/api/licensesX").handled).toBe(false);
    expect(get("/api/designs").handled).toBe(false);
    const none = fakeRes();
    expect(handleLicences("/api/licenses", none as unknown as ServerResponse, "/nowhere")).toBe(true);
    expect(none.statusCode).toBe(404);
  });

  it("escapes what it puts in the page", () => {
    const html = licencePage({ about: "<a>", occt: "x & y", files: [{ file: "a b.txt", title: "<t>", covers: "c", source: "s" }] });
    expect(html).toContain("&lt;a&gt;");
    expect(html).toContain("x &amp; y");
    expect(html).toContain('href="./a%20b.txt"');
  });
});
