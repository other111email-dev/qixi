/**
 * The shipped technologies' READMEs (Qixi Q0010) are what seeding writes into a knowledge base: the same front matter
 * and description, from `technologyReadmeFor` (kb-host). `ZHINU_WRITE_READMES=1` rewrites them from it.
 */
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { SHIPPED_OTHER_TECHNOLOGY_FILES, SHIPPED_TECHNOLOGY_FILES, writeTechnologyFile } from "@zhinu/board";
import { technologyReadmeText } from "@zhinu/kb";
import { technologyReadmeFor } from "@zhinu/kb-host";

describe("shipped technology READMEs (Q0010)", () => {
  it("each shipped folder's README.md is the one seeding writes", () => {
    const raws = [...SHIPPED_TECHNOLOGY_FILES.map((f) => JSON.parse(writeTechnologyFile(f)) as Record<string, unknown>), ...SHIPPED_OTHER_TECHNOLOGY_FILES];
    for (const raw of raws) {
      const r = technologyReadmeFor(raw, "Zhinü");
      const text = technologyReadmeText(r.meta, r.description);
      const path = join(import.meta.dirname, "../../board/src/layout/technologies", String(raw.id), "README.md");
      if (process.env.ZHINU_WRITE_READMES === "1") writeFileSync(path, text);
      expect(readFileSync(path, "utf8"), String(raw.id)).toBe(text);
    }
  });
});
