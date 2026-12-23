/**
 * What a page's bundle is made of (batch 41 p2, F20): a Vite plugin that, when `QIXI_BUNDLE_REPORT=<file.json>` is
 * set, writes every chunk of the build with its size, whether the page loads it at start (the entry and its static
 * imports) and the bytes each source module adds to it. Off otherwise: an ordinary build is unchanged.
 *
 *   QIXI_BUNDLE_REPORT=/tmp/zhinu.json pnpm --filter @zhinu/web build
 *   node scripts/bundle-report-show.mjs /tmp/zhinu.json      # the table: first-screen chunks, biggest modules
 */
import { writeFileSync } from "node:fs";

interface ChunkLike {
  type: "chunk" | "asset";
  fileName: string;
  isEntry?: boolean;
  isDynamicEntry?: boolean;
  imports?: string[];
  dynamicImports?: string[];
  code?: string;
  source?: string | Uint8Array;
  modules?: Record<string, { renderedLength: number }>;
}

/** Groups a module id into a package or source folder, so the report reads "three", "@xterm/xterm", "apps/zhinu/web/src/board". */
export function moduleGroup(id: string): string {
  const clean = id.replace(/^\0/, "").replace(/\?.*$/, "");
  const nm = clean.lastIndexOf("/node_modules/");
  if (nm >= 0) {
    const rest = clean.slice(nm + "/node_modules/".length).split("/");
    return rest[0]!.startsWith("@") ? `${rest[0]}/${rest[1]}` : rest[0]!;
  }
  const m = /\/((?:apps|packages)\/.*)$/.exec(clean);
  if (!m) return clean;
  const parts = m[1]!.split("/");
  // apps/zhinu/web/src/<dir> or packages/<pkg>/src/<dir>
  const src = parts.indexOf("src");
  return src >= 0 ? parts.slice(0, Math.min(parts.length - 1, src + 2)).join("/") : parts.slice(0, -1).join("/");
}

export function bundleReport() {
  const out = process.env.QIXI_BUNDLE_REPORT;
  return {
    name: "qixi-bundle-report",
    apply: "build" as const,
    generateBundle(this: { getModuleIds(): Iterable<string>; getModuleInfo(id: string): { importers: readonly string[] } | null }, _opts: unknown, bundle: Record<string, ChunkLike>) {
      if (!out) return;
      // Who imports each module statically: why a module is on the first screen (`--why <module>` in the viewer).
      const importers: Record<string, string[]> = {};
      for (const id of this.getModuleIds()) {
        const by = this.getModuleInfo(id)?.importers ?? [];
        if (by.length) importers[id] = [...by];
      }
      const chunks = Object.values(bundle).filter((c) => c.type === "chunk");
      const byName = new Map(chunks.map((c) => [c.fileName, c]));
      const initial = new Set<string>();
      const visit = (f: string) => {
        if (initial.has(f)) return;
        initial.add(f);
        for (const i of byName.get(f)?.imports ?? []) visit(i);
      };
      for (const c of chunks) if (c.isEntry) visit(c.fileName);
      const report = {
        chunks: chunks.map((c) => ({
          file: c.fileName,
          bytes: Buffer.byteLength(c.code ?? ""),
          entry: !!c.isEntry,
          dynamicEntry: !!c.isDynamicEntry,
          initial: initial.has(c.fileName),
          imports: c.imports ?? [],
          dynamicImports: c.dynamicImports ?? [],
          modules: Object.fromEntries(Object.entries(c.modules ?? {}).map(([id, m]) => [id, m.renderedLength])),
        })),
        importers,
        assets: Object.values(bundle).filter((c) => c.type === "asset").map((a) => ({ file: a.fileName, bytes: typeof a.source === "string" ? Buffer.byteLength(a.source) : (a.source?.byteLength ?? 0) })),
      };
      writeFileSync(out, JSON.stringify(report, null, 1));
    },
  };
}
