/**
 * Batch 27 night A's library and technology steps (kbSchemaVersion 5 → 6; Qixi Q0009, Q0010), run inside S's
 * migration (`cell-layout.ts` `V6_STEPS`, after `cells` so designs are in `views/schematic/`):
 *
 *   `libraries`     every `libraries/<lib>/` at library format v4 → v5 (`@zhinu/kb` libraryFilesV4toV5: README.md and a
 *                   folder per cell; content unchanged), its `library.json` and `cells/` to
 *                   `_kb/local/backups/kb-v6/libraries/<lib>/`; `real-parts` → `parts` when there's no `parts` yet (e12),
 *                   its stale description put right, and the library name in every cell's `libraries.json` (stack and
 *                   bindings) follows. A library older than v4 is left for Zhinü's own library migration (it runs at
 *                   start, packages/server/src/library-migrate.ts), logged. The knowledge base's `libraries/README.md`
 *                   gets today's words when it still says what Zhinü wrote.
 *   `technologies`  every `technologies/<id>.tech.json` → `technologies/<id>/technology.json` (its schemaVersion to 3;
 *                   nothing else in it changes) + a README.md from the file (id, kind, title, version, provenance, a
 *                   shipped copy's origin, a PDK's pin); `technologies/README.md` gets today's words when it still says
 *                   what Zhinü wrote. A PDK found installed in Zhinü's default place goes to `_kb/local/technologies.json`.
 *
 * Both plan only what is left to do, so a second run plans nothing.
 */
import { existsSync, lstatSync, readdirSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import {
  isAbsolutePath, KB_BACKUPS_DIR, KB_LOCAL_LIBRARIES, KB_LOCAL_TECHNOLOGIES, LIBRARIES_README, libraryCellId, type LocalLibraryPaths, libraryFilesV4toV5, OLD_OWN_PARTS_LIBRARY, OLD_TECHNOLOGY_SUFFIX, OWN_PARTS_LIBRARY, parseFrontMatter, SHIPPED_TECHNOLOGY_DESCRIPTIONS, SHIPPED_TECHNOLOGY_PINS,
  technologyPaths, technologyReadmeText, type TechnologyReadmeMeta,
} from "@zhinu/kb";
import { readLibraryFolderFiles } from "./library-folder.ts";

/** What S's runner gives a step (cell-layout.ts `StepContext`, repeated so this file stands alone). */
export interface LtStepContext {
  kb: string;
  now: string;
  by: string;
  move(from: string, to: string): void;
  write(rel: string, text: string, before: string | undefined): void;
  prune(rel: string): void;
  note(msg: string): void;
  planned(rel: string): boolean;
}
export interface LtStep {
  id: string;
  decisions: string[];
  plan(ctx: LtStepContext): void;
}

const lstat = (p: string) => {
  try {
    return lstatSync(p);
  } catch {
    return undefined;
  }
};
const isDir = (p: string) => !!lstat(p)?.isDirectory();
const isFile = (p: string) => !!lstat(p)?.isFile();
const list = (p: string) => {
  try {
    return readdirSync(p).sort();
  } catch {
    return [];
  }
};
const readText = (p: string) => {
  try {
    return readFileSync(p, "utf8");
  } catch {
    return undefined;
  }
};

/** What the libraries README said before e12 (Zhinü wrote it; a person's own text is left alone). */
export const OLD_LIBRARIES_READMES = [
  `# Libraries

Library cells (Zhinü D0347, D0459): parts, standards and PDK devices, one library per folder. A PDK is a library
here (a stub naming where the installed PDK is, its version and a hash) plus a pinned technology file in
\`technologies/\`.
`,
];
export const LIBRARIES_README_V6 = LIBRARIES_README;

/** What the technologies README said before e13 (Zhinü wrote it). */
export const OLD_TECHNOLOGIES_READMES = [
  `# Technologies

This knowledge base's fab processes and chip PDKs (Zhinü D0410, D0449): one \`<id>.tech.json\` each, used in place of
Zhinü's shipped technology with the same id. Zhinü copied its shipped ones in when this knowledge base got the folder;
each copy's \`shipped\` says which version it came from. Edit a copy, or add your own (\`zhinu tech copy\`,
\`zhinu tech import-kicad\`); a board keeps its own copy of the technology it was made in.
`,
];
export const TECHNOLOGIES_README_V6 = `# Technologies

This knowledge base's processes (Zhinü D0410, D0449; Qixi Q0010): one folder per technology, \`<id>/README.md\` (what it
is, its version, where it came from, a PDK's pin) and \`<id>/technology.json\` (the data), used in place of a shipped
technology with the same id. Kinds: pcb, ic, package (Zhinü's layout reads them) and mechanical processes
(sheet-metal: Niulang's sheet metal reads it; cnc-milling, cnc-turning, additive, laser-cut, injection-moulding as
they come). A full PDK is pinned, not copied: each machine says where it is installed (\`_kb/local/technologies.json\`).
Zhinü copied its shipped technologies in when this knowledge base got the folder; edit a copy, or add your own
(\`zhinu tech copy\`, \`zhinu tech import-kicad\`); a board keeps its own copy of the technology it was made in.
`;

/** The stale line in Ben's `real-parts` description (e12: only RC_L is there). */
const STALE_REAL_PARTS = /^Real, orderable parts: an XO and an op-amp\b.*$/;
const PARTS_DESCRIPTION = "This knowledge base's own approved parts, across vendors (was real-parts, renamed in batch 27 e12, Qixi Q0009)";

/** e12: library folders to v5, `real-parts` → `parts`, bindings follow. */
export const librariesStep: LtStep = {
  id: "libraries",
  decisions: ["Q0009"],
  plan(ctx) {
    const top = join(ctx.kb, "libraries");
    if (!isDir(top)) return;
    const libs = list(top).filter((n) => !n.startsWith(".") && isDir(join(top, n)));
    const rename = libs.includes(OLD_OWN_PARTS_LIBRARY) && !libs.includes(OWN_PARTS_LIBRARY) && !existsSync(join(top, OWN_PARTS_LIBRARY));
    const localPaths: LocalLibraryPaths["cells"] = {};
    /** The rename was planned (cells' bindings follow only then). */
    let moved = false;
    for (const lib of libs) {
      const rel = `libraries/${lib}`;
      const dir = join(ctx.kb, rel);
      const metaText = readText(join(dir, "library.json"));
      const newName = rename && lib === OLD_OWN_PARTS_LIBRARY ? OWN_PARTS_LIBRARY : undefined;
      if (metaText !== undefined) {
        let version = 0;
        let description: string | undefined;
        try {
          const m = JSON.parse(metaText) as { schemaVersion?: number; description?: string };
          version = m.schemaVersion ?? 0;
          description = m.description;
        } catch {
          ctx.note(`${rel}/library.json isn't JSON: left as it is`);
          continue;
        }
        if (version !== 4) {
          ctx.note(`${rel}: library format v${version}, not v4: Zhinü's library migration brings it forward when it starts`);
          continue;
        }
        let files: Record<string, string>;
        try {
          const fixed = newName && description && STALE_REAL_PARTS.test(description) ? PARTS_DESCRIPTION : undefined;
          // A datasheet path on this computer (Q0005): out of the shared cell, into _kb/local/libraries.json by the cell's id.
          const src = readLibraryFolderFiles(dir);
          for (const [p, text] of Object.entries(src)) {
            if (!/^cells\/[^/]+\.json$/.test(p)) continue;
            let c: Record<string, unknown>;
            try {
              c = JSON.parse(text) as Record<string, unknown>;
            } catch {
              continue;
            }
            if (typeof c.datasheet !== "string" || !isAbsolutePath(c.datasheet) || typeof c.name !== "string") continue;
            const id = typeof c.id === "string" ? c.id : libraryCellId(newName ?? lib, c.name);
            localPaths[id] = { datasheet: c.datasheet };
            const { datasheet: _d, ...rest } = c;
            src[p] = JSON.stringify(rest);
            ctx.note(`${rel}: ${c.name}'s datasheet path on this computer moved to ${KB_LOCAL_LIBRARIES} (Q0005)`);
          }
          files = libraryFilesV4toV5(src, { ...(newName ? { rename: newName } : {}), ...(fixed ? { description: fixed } : {}) });
        } catch (e) {
          ctx.note(`${rel}: can't be split into cell folders (${(e as Error).message}); left as it is`);
          continue;
        }
        const backup = `${KB_BACKUPS_DIR}/kb-v6/libraries/${lib}`;
        ctx.move(`${rel}/library.json`, `${backup}/library.json`);
        if (isDir(join(dir, "cells"))) ctx.move(`${rel}/cells`, `${backup}/cells`);
        for (const [p, text] of Object.entries(files)) {
          if (p.startsWith("cells/") || p === "library.json") continue;
          ctx.write(`${rel}/${p}`, text, readText(join(dir, p)));
        }
        ctx.note(`${rel}: library format v4 → v5 (${Object.keys(files).filter((p) => /^[^/]+\/README\.md$/.test(p)).length} cell folders); old files in ${backup}/`);
      } else if (newName) {
        // Already v5 (a README and cell folders): its README and its cells name the library; they follow the rename.
        const readme = readText(join(dir, "README.md"));
        if (readme === undefined || parseFrontMatter(readme).fm.format !== "zhinu-library") {
          ctx.note(`${rel}: not a library folder Zhinü reads; not renamed`);
          continue;
        }
        ctx.write(`${rel}/README.md`, readme.replace(/^(name:\s*)real-parts\s*$/m, `$1${newName}`), readme);
        for (const d of list(dir)) {
          const t = readText(join(dir, d, "README.md"));
          if (t !== undefined && /^library:\s*real-parts\s*$/m.test(t)) ctx.write(`${rel}/${d}/README.md`, t.replace(/^(library:\s*)real-parts\s*$/m, `$1${newName}`), t);
        }
      }
      if (newName) {
        ctx.move(rel, `libraries/${newName}`);
        moved = true;
        ctx.note(`${rel} → libraries/${newName} (e12)`);
      }
    }
    if (moved) {
      // Cells that name the library (their stack, their parts' bindings) follow the rename.
      const re = new RegExp(`("library"\\s*:\\s*)"${OLD_OWN_PARTS_LIBRARY}"`, "g");
      const seen = new Set<string>();
      const walk = (r: string, depth: number) => {
        if (depth > 6) return;
        for (const n of list(join(ctx.kb, r))) {
          if (n.startsWith(".") || n === "node_modules") continue;
          const x = `${r}/${n}`;
          if (isDir(join(ctx.kb, x))) walk(x, depth + 1);
          else if (n === "libraries.json" && !seen.has(x)) {
            seen.add(x);
            const t = readText(join(ctx.kb, x));
            if (t && re.test(t)) {
              ctx.write(x, t.replace(re, `$1"${OWN_PARTS_LIBRARY}"`), t);
              ctx.note(`${x}: ${OLD_OWN_PARTS_LIBRARY} → ${OWN_PARTS_LIBRARY}`);
            }
            re.lastIndex = 0;
          }
        }
      };
      for (const r of ["projects", "libraries"]) if (isDir(join(ctx.kb, r))) walk(r, 0);
    }
    if (Object.keys(localPaths).length) {
      const before = readText(join(ctx.kb, KB_LOCAL_LIBRARIES));
      let cur: LocalLibraryPaths = { schemaVersion: 1, kind: "library-machine-paths", cells: {} };
      try {
        if (before) cur = JSON.parse(before) as LocalLibraryPaths;
      } catch {
        // a new file
      }
      ctx.write(KB_LOCAL_LIBRARIES, `${JSON.stringify({ ...cur, cells: { ...cur.cells, ...localPaths } }, null, 2)}\n`, before);
    }
    const readme = readText(join(top, "README.md"));
    if (readme !== undefined && OLD_LIBRARIES_READMES.includes(readme)) ctx.write("libraries/README.md", LIBRARIES_README_V6, readme);
  },
};

/** A shipped technology's README meta and description, or a knowledge base's own from its file. */
export function technologyReadmeFor(file: Record<string, unknown>, shippedFrom?: string): { meta: TechnologyReadmeMeta; description: string } {
  const id = String(file.id);
  const prov = file.provenance as TechnologyReadmeMeta["provenance"] | undefined;
  const shipped = file.shipped as { id?: string; version?: number } | undefined;
  const meta: TechnologyReadmeMeta = {
    id, kind: String(file.kind), title: String(file.name ?? id),
    ...(typeof file.version === "number" ? { version: file.version } : {}),
    ...(shippedFrom ? { shippedFrom } : shipped?.id ? { shippedFrom: "Zhinü", copiedFrom: { id: shipped.id, version: shipped.version } } : {}),
    ...(SHIPPED_TECHNOLOGY_PINS[id] ? { pin: SHIPPED_TECHNOLOGY_PINS[id] } : {}),
    ...(prov ? { provenance: prov } : {}),
  };
  const what = SHIPPED_TECHNOLOGY_DESCRIPTIONS[shipped?.id ?? id] ?? (typeof file.source === "string" ? `Source: ${file.source}` : `A ${meta.kind} technology.`);
  const sources = Array.isArray(file.sources) ? (file.sources as { id?: string; title?: string; url?: string; checked?: string }[]).filter((x) => x && (x.url || x.title)) : [];
  const description = sources.length ? `${what}\n\n## Sources\n\n${sources.map((x) => `- ${x.id ? `${x.id}: ` : ""}${x.title ?? ""}${x.url ? ` (${x.url})` : ""}${x.checked ? `, checked ${x.checked}` : ""}`).join("\n")}` : what;
  return { meta, description };
}

/** e13: `<id>.tech.json` → `<id>/technology.json` + README.md. */
export const technologiesStep: LtStep = {
  id: "technologies",
  decisions: ["Q0010"],
  plan(ctx) {
    const top = join(ctx.kb, "technologies");
    if (!isDir(top)) return;
    for (const f of list(top).filter((n) => n.endsWith(OLD_TECHNOLOGY_SUFFIX) && isFile(join(top, n)))) {
      const id = f.slice(0, -OLD_TECHNOLOGY_SUFFIX.length);
      const p = technologyPaths(id);
      if (existsSync(join(ctx.kb, p.dir))) {
        ctx.note(`${p.old}: ${p.dir}/ is there already; left as it is (the folder wins)`);
        continue;
      }
      const text = readText(join(ctx.kb, p.old))!;
      let file: Record<string, unknown>;
      try {
        file = JSON.parse(text) as Record<string, unknown>;
      } catch {
        ctx.note(`${p.old} isn't JSON: left as it is`);
        continue;
      }
      ctx.move(p.old, p.file);
      const bumped = text.replace(/"schemaVersion":\s*[12]\b/, '"schemaVersion": 3');
      if (bumped !== text) ctx.write(p.old, bumped, text); // re-targeted to the moved file
      const r = technologyReadmeFor(file);
      ctx.write(p.readme, technologyReadmeText(r.meta, r.description), undefined);
      ctx.note(`${p.old} → ${p.dir}/ (README.md + technology.json)`);
    }
    const readme = readText(join(top, "README.md"));
    if (readme !== undefined && OLD_TECHNOLOGIES_READMES.includes(readme)) ctx.write("technologies/README.md", TECHNOLOGIES_README_V6, readme);
    // A PDK installed where Zhinü puts it: this machine's path, in _kb/local/ (never in a shared file).
    const local = readText(join(ctx.kb, KB_LOCAL_TECHNOLOGIES));
    if (local === undefined) {
      const found: Record<string, { pdk: string }> = {};
      for (const [id, pin] of Object.entries(SHIPPED_TECHNOLOGY_PINS)) {
        const dir = join(homedir(), ".cache/zhinu/pdks", pin.name);
        if ((existsSync(join(top, `${id}${OLD_TECHNOLOGY_SUFFIX}`)) || existsSync(join(top, id))) && isDir(dir)) found[id] = { pdk: dir };
      }
      if (Object.keys(found).length) ctx.write(KB_LOCAL_TECHNOLOGIES, `${JSON.stringify({ schemaVersion: 1, kind: "technology-installs", technologies: found }, null, 2)}\n`, undefined);
    }
  },
};

/** Whether a README is a library's (v5). */
export const isLibraryReadme = (text: string) => parseFrontMatter(text).fm.format === "zhinu-library";
