// The containment checks moved to isInside (batch 40 q6) keep their Linux behaviour: a file inside the folder is
// read, `..` escapes and a sibling folder sharing the name's start are refused. (Windows-shaped inputs are tested on
// the helper itself with path.win32, packages/kb-host/src/os-path.test.ts, and on GitHub's Windows runner.)
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { readDesignFile } from "./designs.ts";
import { readAttachment } from "./chat.ts";

let tmp: string;
beforeEach(() => {
  tmp = mkdtempSync(join(tmpdir(), "zhinu-q6-"));
});
afterEach(() => rmSync(tmp, { recursive: true, force: true }));

describe("readDesignFile", () => {
  it("reads a schematic inside the design folder, refuses escapes and sibling folders", () => {
    const dir = join(tmp, "d");
    mkdirSync(join(dir, "sub"), { recursive: true });
    mkdirSync(join(tmp, "d2"));
    writeFileSync(join(dir, "a.kicad_sch"), "(kicad_sch)");
    writeFileSync(join(dir, "sub", "b.kicad_sch"), "(sub)");
    writeFileSync(join(tmp, "d2", "c.kicad_sch"), "(other)");
    const d = { id: "x", label: "x", dir, root: "a.kicad_sch" };
    expect(readDesignFile(d, "a.kicad_sch")).toBe("(kicad_sch)");
    expect(readDesignFile(d, "sub/b.kicad_sch")).toBe("(sub)");
    expect(() => readDesignFile(d, "../d2/c.kicad_sch")).toThrow(/Not allowed/);
    expect(() => readDesignFile(d, "../d/../d2/c.kicad_sch")).toThrow(/Not allowed/);
    expect(() => readDesignFile(d, "sub")).toThrow(/Not allowed/);
  });
});

describe("readAttachment", () => {
  it("reads only images under chat/attachments", () => {
    mkdirSync(join(tmp, "attachments"));
    mkdirSync(join(tmp, "attachments2"));
    writeFileSync(join(tmp, "attachments", "a.png"), "png");
    writeFileSync(join(tmp, "attachments2", "b.png"), "png");
    expect(readAttachment(tmp, "attachments/a.png").mediaType).toBe("image/png");
    expect(() => readAttachment(tmp, "attachments2/b.png")).toThrow(/No such chat attachment/);
    expect(() => readAttachment(tmp, "attachments/../attachments2/b.png")).toThrow(/No such chat attachment/);
  });
});
