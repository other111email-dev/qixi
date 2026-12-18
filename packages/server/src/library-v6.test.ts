/**
 * Library format v6 on disk (batch 32 g3, D0507): a v5 folder's symbols get their fields' places; the files changed are
 * copied into the knowledge base's backups first; the README's version is written last, so a crash midway leaves a
 * v5 folder the next start finishes; a second run changes nothing. TEST DATA.
 */
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { LIBRARY_SCHEMA_VERSION, type LibraryCell, LibSymbol, saveLibrary } from "@zhinu/core";
import { readLibraryFolderFiles } from "@zhinu/kb-host";
import { expect, it } from "vitest";
import { upgradeLibraryFolder } from "./library-migrate.ts";

const cell = {
  name: "TEST-AMP", kind: "opamp", role: "family", implements: [], description: "", keywords: [], parameters: {}, constraints: [], views: {}, revision: 1, revisions: [],
  symbol: LibSymbol.parse({ libId: "mine:TEST-AMP", fields: { Reference: "U", Value: "TEST-AMP" }, power: "none", unitCount: 1, pins: [], graphics: [] }),
  provenance: { origin: "human", createdBy: { kind: "human", id: "Ben" }, createdAt: "2026-12-10T00:00:00Z", verification: { level: "unverified", stale: false, history: [] } },
} as unknown as LibraryCell;

it("a v5 library folder moves to v6 with a backup of what changed; again, nothing changes", () => {
  const kb = mkdtempSync(join(tmpdir(), "zhinu-lib6-"));
  const files = saveLibrary({ name: "mine", title: "", description: "", cells: { "TEST-AMP": cell } });
  files["README.md"] = files["README.md"]!.replace(/schemaVersion: \d+/, "schemaVersion: 5");
  for (const [p, t] of Object.entries(files)) {
    mkdirSync(dirname(join(kb, "libraries/mine", p)), { recursive: true });
    writeFileSync(join(kb, "libraries/mine", p), t);
  }
  const before = readFileSync(join(kb, "libraries/mine/TEST-AMP/views/symbol/symbol.json"), "utf8");
  const r = upgradeLibraryFolder(kb, "libraries/mine");
  expect(r).toMatchObject({ library: "mine", from: 5, to: LIBRARY_SCHEMA_VERSION, written: true });
  expect(r.backup).toMatch(/libraries-v5\/mine-/);
  expect(readFileSync(join(kb, r.backup!, "TEST-AMP/views/symbol/symbol.json"), "utf8")).toBe(before);
  const now = readLibraryFolderFiles(join(kb, "libraries/mine"));
  expect(now["README.md"]).toMatch(new RegExp(`schemaVersion: ${LIBRARY_SCHEMA_VERSION}\\n`));
  expect(JSON.parse(now["TEST-AMP/views/symbol/symbol.json"]!).symbol.fieldAt.Reference).toEqual({ at: { x: 3.81, y: 1.27 }, angle: 0, h: "left" });
  expect(upgradeLibraryFolder(kb, "libraries/mine")).toMatchObject({ from: LIBRARY_SCHEMA_VERSION, to: LIBRARY_SCHEMA_VERSION, written: false });
  expect(readLibraryFolderFiles(join(kb, "libraries/mine"))).toEqual(now);
});

it("a crash after the symbols but before the README: the next run finishes it, the symbols not changed twice", () => {
  const kb = mkdtempSync(join(tmpdir(), "zhinu-lib6-"));
  const moved = { Reference: { at: { x: -2.54, y: 6.35 }, angle: 0, h: "left" as const } };
  const files = saveLibrary({ name: "mine", title: "", description: "", cells: { "TEST-AMP": { ...cell, symbol: { ...cell.symbol, fieldAt: moved } } } });
  files["README.md"] = files["README.md"]!.replace(/schemaVersion: \d+/, "schemaVersion: 5");
  for (const [p, t] of Object.entries(files)) {
    mkdirSync(dirname(join(kb, "libraries/mine", p)), { recursive: true });
    writeFileSync(join(kb, "libraries/mine", p), t);
  }
  const r = upgradeLibraryFolder(kb, "libraries/mine");
  expect(r).toMatchObject({ from: 5, to: LIBRARY_SCHEMA_VERSION, written: true });
  // The symbol had its places, so it isn't changed (or copied); only the README's version is, and it is copied first.
  expect(readLibraryFolderFiles(join(kb, r.backup!))).toEqual({ "README.md": files["README.md"] });
  expect(JSON.parse(readFileSync(join(kb, "libraries/mine/TEST-AMP/views/symbol/symbol.json"), "utf8")).symbol.fieldAt).toEqual(moved);
});
