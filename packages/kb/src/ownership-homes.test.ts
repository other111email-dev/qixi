/** Qixi Q0027 (batch 34 k2): the ownership homes follow the cell layout, library cells too. */
import { describe, expect, it } from "vitest";
import { newKbFiles } from "./config.ts";
import { rewriteOwnershipV6 } from "./kb-files.ts";
import { matchesHome, parseOwnership, rulesFor } from "./ownership.ts";
import { homesWithLibraries, withLibraryHomes } from "./ownership-homes.ts";

/** Ben's `_kb/ownership.md` on 2026-12-12 (after the warn switch), front matter as it is. */
const BENS = `---
id: kb-ownership
kind: ownership
# warn: writes go through and problems are reported. block: writes with problems are refused.
# An experiment (Zhinü D0108 §6); decide from \`zhinu kb metrics\` after real use.
mode: warn
rules:
  - kinds: [project]
    home: ["projects/*/README.md"]
    owner: whoever owns the project
  - kinds: [cell, item]
    home: ["projects/*/*/README.md", "libraries/*/*/README.md"]
    owner: whoever owns the item
  - kinds: [mechanical-body, named-ref, assembly]
    home: ["projects/**/views/3d/**", "projects/**/views/assembly/**", "projects/**/views/layout/derived/**"]
    owner: mechanical engineering
  - kinds: [interface]
    home: ["projects/**/knowledge/knowledge.jsonl"]
    owner: mechanical and electronics together
  - kinds: [fact, expected, role, behaviour, failure, equation, group, sim-result, fault, kept, kept-snapshot]
    home: ["projects/**/knowledge/**"]
    owner: design engineering
  - kinds: [unit]
    home: ["projects/*/*/production/units/*/record.md"]
    owner: production
  - kinds: [datasheet, manual]
    home: ["projects/**/released/**"]
    owner: product management
---
# Ownership

Ben's notes stay.
`;

const rules = (text: string) => parseOwnership(text).ownership!;
const homeOf = (text: string, kind: string, path: string) => rulesFor(rules(text), kind).some((r) => matchesHome(path, r));

describe("withLibraryHomes (Q0027)", () => {
  it("gives library cells the homes project cells have, keeping comments, mode, prose and every other line", () => {
    const r = withLibraryHomes(BENS);
    expect(r.left).toEqual([]);
    expect(r.added).toEqual([
      "[mechanical-body, named-ref, assembly]: libraries/**/views/3d/**",
      "[mechanical-body, named-ref, assembly]: libraries/**/views/assembly/**",
      "[mechanical-body, named-ref, assembly]: libraries/**/views/layout/derived/**",
      "[interface]: libraries/**/knowledge/knowledge.jsonl",
      "[fact, expected, role, behaviour, failure, equation, group, sim-result, fault, kept, kept-snapshot]: libraries/**/knowledge/**",
      "[datasheet, manual]: projects/**/views/datasheet/**",
      "[datasheet, manual]: libraries/**/views/datasheet/**",
    ]);
    // Only home lines changed: the same number of lines, every other line byte for byte.
    const a = BENS.split("\n"), b = r.text.split("\n");
    expect(b.length).toBe(a.length);
    a.forEach((l, i) => {
      if (!/^\s*home:/.test(l)) expect(b[i]).toBe(l);
    });
    expect(r.text).toContain('    home: ["projects/**/views/3d/**", "libraries/**/views/3d/**", "projects/**/views/assembly/**", "libraries/**/views/assembly/**", "projects/**/views/layout/derived/**", "libraries/**/views/layout/derived/**"]');
    // No home lost, and the old ones still where they were.
    for (const rule of rules(BENS).rules) {
      const after = rules(r.text).rules.find((x) => x.kinds.join() === rule.kinds.join())!;
      expect(after.home.filter((h) => rule.home.includes(h))).toEqual(rule.home);
    }
    expect(rules(r.text).rules.length).toBe(rules(BENS).rules.length);
  });

  it("puts n4's and m1's library writes in their homes, and nothing else gains one", () => {
    const t = withLibraryHomes(BENS).text;
    expect(homeOf(t, "mechanical-body", "libraries/parts/ZT-01/views/3d/3d.jsonl")).toBe(true);
    expect(homeOf(t, "named-ref", "libraries/parts/ZT-01/views/3d/3d.jsonl")).toBe(true);
    expect(homeOf(t, "assembly", "libraries/parts/ZT-01/views/assembly/assembly.jsonl")).toBe(true);
    expect(homeOf(t, "fact", "libraries/parts/ZT-01/knowledge/knowledge.jsonl")).toBe(true);
    expect(homeOf(t, "fact", "libraries/parts/ZT-01/views/datasheet/knowledge/knowledge.jsonl")).toBe(true);
    expect(homeOf(t, "interface", "libraries/parts/ZT-01/views/assembly/knowledge/knowledge.jsonl")).toBe(true);
    expect(homeOf(t, "datasheet", "libraries/parts/ZT-01/views/datasheet/datasheet.json")).toBe(true);
    expect(homeOf(t, "datasheet", "projects/p/c/views/datasheet/datasheet.json")).toBe(true);
    // Before, none of these had a home.
    expect(homeOf(BENS, "named-ref", "libraries/parts/ZT-01/views/3d/3d.jsonl")).toBe(false);
    expect(homeOf(BENS, "fact", "libraries/parts/ZT-01/knowledge/knowledge.jsonl")).toBe(false);
    // Still outside: a library's top, a library cell's other views, a unit outside a project.
    expect(homeOf(t, "fact", "libraries/parts/README.md")).toBe(false);
    expect(homeOf(t, "named-ref", "libraries/parts/ZT-01/views/layout/layout.jsonl")).toBe(false);
    expect(homeOf(t, "named-ref", "scratch/x/views/3d/3d.jsonl")).toBe(false);
    expect(homeOf(t, "unit", "libraries/parts/ZT-01/production/units/1/record.md")).toBe(false);
  });

  it("never touches mode (warn or block), and a second run changes nothing", () => {
    for (const mode of ["warn", "block"]) {
      const text = BENS.replace("mode: warn", `mode: ${mode}`);
      const once = withLibraryHomes(text).text;
      expect(rules(once).mode).toBe(mode);
      expect(once).toContain(`\nmode: ${mode}\n`);
      const twice = withLibraryHomes(once);
      expect(twice.added).toEqual([]);
      expect(twice.text).toBe(once);
    }
  });

  it("the shipped default and a v6 rewrite of Niulang's old homes already have them", () => {
    const shipped = newKbFiles("T")["_kb/ownership.md"]!;
    expect(withLibraryHomes(shipped)).toEqual({ text: shipped, added: [], left: [] });
    expect(homeOf(shipped, "fact", "libraries/parts/X/knowledge/knowledge.jsonl")).toBe(true);
    expect(homeOf(shipped, "datasheet", "libraries/parts/X/views/datasheet/datasheet.json")).toBe(true);
    const old = `---\nid: kb-ownership\nkind: ownership\nmode: block\nrules:\n  - kinds: [mechanical-body, named-ref, assembly]\n    home: ["projects/**/mechanical/**"]\n    owner: mechanical engineering\n---\n`;
    const v6 = rewriteOwnershipV6(old);
    expect(homeOf(v6, "named-ref", "libraries/parts/X/views/3d/3d.jsonl")).toBe(true);
    expect(withLibraryHomes(v6).added).toEqual([]);
  });

  it("keeps a home list it can't edit as one line as it is, and says so", () => {
    const block = `---\nid: kb-ownership\nkind: ownership\nmode: warn\nrules:\n  - kinds: [fact]\n    home:\n      - "projects/**/knowledge/**"\n    owner: x\n  - kinds: [role]\n    home: "projects/**/knowledge/**"\n  - kinds: [instrument]\n    home:\n      - "lab/instruments/*"\n---\n`;
    const r = withLibraryHomes(block);
    expect(r.text).toBe(block);
    expect(r.added).toEqual([]);
    expect(r.left).toEqual([
      "[fact]: its home isn't one [ … ] line; add the library homes by hand (Q0027)",
      "[role]: its home isn't one [ … ] line; add the library homes by hand (Q0027)",
    ]);
  });

  it("says so for a flow list spread over several lines, and leaves it (batch 34 review)", () => {
    const multi = `---\nid: kb-ownership\nmode: block\nrules:\n  - kinds: [fact]\n    home: [\n      "projects/**/knowledge/**",\n    ]\n---\n`;
    const r = withLibraryHomes(multi);
    expect(r.text).toBe(multi);
    expect(r.added).toEqual([]);
    expect(r.left).toEqual(["[fact]: its home list spans several lines; add the library homes by hand (Q0027)"]);
  });

  it("leaves a file with no front matter, or front matter that isn't YAML, as it is", () => {
    expect(withLibraryHomes("# just prose\n").text).toBe("# just prose\n");
    const bad = `---\nmode: [warn\nrules:\n  - home: ["projects/**/knowledge/**"]\n---\n`;
    expect(withLibraryHomes(bad).text).toBe(bad);
  });

  it("keeps CRLF line ends and a comment after the list", () => {
    const crlf = `---\r\nid: kb-ownership\r\nmode: block\r\nrules:\r\n  - kinds: [fact]\r\n    home: ["projects/**/knowledge/**"] # Ben's\r\n---\r\n`;
    const r = withLibraryHomes(crlf);
    expect(r.text).toBe(crlf.replace('["projects/**/knowledge/**"]', '["projects/**/knowledge/**", "libraries/**/knowledge/**"]'));
  });

  it("homesWithLibraries adds after the home it follows, once", () => {
    expect(homesWithLibraries(["a", "projects/**/released/**", "b"])).toEqual(["a", "projects/**/released/**", "projects/**/views/datasheet/**", "libraries/**/views/datasheet/**", "b"]);
    expect(homesWithLibraries(["projects/**/released/**", "libraries/**/views/datasheet/**"])).toEqual(["projects/**/released/**", "projects/**/views/datasheet/**", "libraries/**/views/datasheet/**"]);
    expect(homesWithLibraries(["lab/instruments/*"])).toEqual(["lab/instruments/*"]);
  });

  it("a cell's home at any depth also fits one whose folder has no ending yet (Q0578)", () => {
    const rule = (home: string) => ({ home: [home] }) as never;
    const home = "projects/**/*.cell/README.md";
    for (const p of ["projects/p/amp.cell/README.md", "projects/amp.cell/README.md", "projects/p/a/b/amp.cell/README.md", "projects/p/amp/README.md"]) expect(matchesHome(p, rule(home)), p).toBe(true);
    for (const p of ["projects/p/README.md", "projects/p/amp.cell/notes/README.md", "libraries/p/amp/README.md"]) expect(matchesHome(p, rule(home)), p).toBe(false);
  });
});
