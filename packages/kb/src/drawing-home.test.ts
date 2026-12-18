/** The drawing kind's home (Niulang 0231, batch 34 d2): `withDrawingHome` adds one rule, as text, and nothing else. */
import { describe, expect, it } from "vitest";
import { newKbFiles } from "./config.ts";
import { DRAWING_HOMES, withDrawingHome } from "./drawing-home.ts";
import { matchesHome, parseOwnership, rulesFor } from "./ownership.ts";
import { withLibraryHomes } from "./ownership-homes.ts";

const BEN = (mode: string) => `---
id: kb-ownership
kind: ownership
# warn: writes go through. block: refused.
mode: ${mode}
rules:
  - kinds: [project]
    home: ["projects/*/README.md"]
    owner: whoever owns the project
  - kinds: [mechanical-body, named-ref, assembly]
    home: ["projects/**/views/3d/**", "libraries/**/views/3d/**"] # Niulang's
    owner: mechanical engineering
  - kinds: [datasheet, manual]
    home: ["projects/**/released/**"]
    owner: product management
---
# Ownership

Ben's notes.
`;

describe("withDrawingHome (Niulang 0231)", () => {
  it("adds the drawing rule after the mechanical one; mode, comments, the other rules and the prose kept", () => {
    for (const mode of ["warn", "block"]) {
      const before = BEN(mode);
      const r = withDrawingHome(before);
      expect(r.added).toBe(true);
      const b = before.split("\n"), a = r.text.split("\n");
      expect(a.length).toBe(b.length + 3);
      const at = b.indexOf("    owner: mechanical engineering") + 1;
      expect(a.slice(0, at)).toEqual(b.slice(0, at));
      expect(a.slice(at, at + 3)).toEqual(["  - kinds: [drawing]", '    home: ["projects/**/views/drawing/**", "libraries/**/views/drawing/**"]', "    owner: mechanical engineering"]);
      expect(a.slice(at + 3)).toEqual(b.slice(at));
      const own = parseOwnership(r.text).ownership!;
      expect(own.mode).toBe(mode);
      const [rule] = rulesFor(own, "drawing");
      expect(matchesHome("projects/p/c/views/drawing/drawings.json", rule!)).toBe(true);
      expect(matchesHome("libraries/parts/ZT-01/views/drawing/drawings.json", rule!)).toBe(true);
      expect(matchesHome("projects/p/c/views/3d/drawings.json", rule!)).toBe(false);
      // A second run changes nothing.
      expect(withDrawingHome(r.text)).toEqual({ text: r.text, added: false });
    }
  });

  it("with no mechanical rule, after the last rule; CRLF kept", () => {
    const noMech = BEN("warn").replace(/  - kinds: \[mechanical-body[^\n]*\n[^\n]*\n[^\n]*\n/, "");
    const r = withDrawingHome(noMech);
    expect(r.added).toBe(true);
    expect(r.text).toMatch(/owner: product management\n {2}- kinds: \[drawing\]\n.*\n {4}owner: mechanical engineering\n---/);
    const crlf = BEN("warn").replace(/\n/g, "\r\n");
    const c = withDrawingHome(crlf);
    expect(c.added).toBe(true);
    expect(c.text).not.toMatch(/[^\r]\n/);
  });

  it("leaves a person's own drawing rule, flow-style rules, no front matter and bad YAML", () => {
    const own = BEN("block").replace("rules:\n", 'rules:\n  - kinds: [drawing]\n    home: ["drawings/**"]\n    owner: Ben\n');
    expect(withDrawingHome(own)).toEqual({ text: own, added: false });
    const flow = '---\nid: o\nkind: ownership\nmode: warn\nrules: [{ kinds: [unit], home: ["u/**"] }]\n---\n';
    const f = withDrawingHome(flow);
    expect(f.added).toBe(false);
    expect(f.text).toBe(flow);
    expect(f.left).toMatch(/by hand/);
    expect(withDrawingHome("# no front matter\n")).toEqual({ text: "# no front matter\n", added: false });
    expect(withDrawingHome("---\nrules: [\n---\n").added).toBe(false);
  });

  it("the shipped default has it already (a fixed point of both migrations' edits)", () => {
    const shipped = newKbFiles("T")["_kb/ownership.md"]!;
    expect(withDrawingHome(shipped)).toEqual({ text: shipped, added: false });
    expect(withLibraryHomes(shipped).added).toEqual([]);
    expect(rulesFor(parseOwnership(shipped).ownership, "drawing")[0]?.home).toEqual([...DRAWING_HOMES]);
  });
});
