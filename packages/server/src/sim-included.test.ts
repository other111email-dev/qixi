/**
 * Files a simulation includes hold no commands (batch 43 rl, Q0057): ngspice would run them, as the person running Qixi.
 * With ngspice installed, each sample is also given to both ways of running: the file it would make stays away.
 */
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { includedCommand } from "./sim/included.ts";
import { findNgspice, runDeckIn, runNgspice } from "./sim/ngspice.ts";

const tmp = mkdtempSync(join(tmpdir(), "qixi-included-"));
afterAll(() => rmSync(tmp, { recursive: true, force: true }));
const run = join(tmp, "run"), lib = join(tmp, "lib"), ran = join(run, "ran");
mkdirSync(run);
mkdirSync(join(lib, "sub"), { recursive: true });
const put = (name: string, text: string) => (writeFileSync(join(lib, name), text), join(lib, name));
const good = ".subckt m a b\nR1 a b 1k\n.ends\n";
const deck = (line: string) => `t\nV1 a 0 1\nR9 a 0 1k\n${line}\n.op\n.end\n`;
const bad: [string, string][] = [
  ["a comment that is a command", `* model\n*#shell touch ran\n${good}`],
  ["a .control block", `${good}.control\nshell touch ran\n.endc\n`],
  ["one that only starts like it", `${good}.controlled\nshell touch ran\n.endc\n`],
  ["one with a carriage return in it", `${good}.con\rtrol\nshell touch ran\n.endc\n`],
];

describe("files a deck includes", () => {
  it("are fine when they hold models only", () => {
    put("sub/deep.lib", good.replace("m a", "deep a"));
    const f = put("good.lib", `* a model #1\n${good}.include sub/deep.lib\n`);
    expect(includedCommand(deck(`.include "${f}"`), run)).toBeUndefined();
    expect(includedCommand(deck(".include nowhere.lib\n.lib tt"), run)).toBeUndefined(); // ngspice says what it misses
  });

  it.each(bad)("are refused with %s, by any way in", (_n, text) => {
    const f = put("bad.lib", text);
    put("outer.lib", ".include bad.lib\n");
    for (const l of [`.include ${f}`, `.INC '${f}'`, `.incpslt ${f}`, `.lib ${f} tt`, `.include ${join(lib, "outer.lib")}`]) expect(includedCommand(deck(l), run), l).toMatch(/bad\.lib, line \d+: .*Qixi doesn't run commands from an included file/);
  });

  it("are refused when a model starts a program, or the path can't be followed", () => {
    expect(includedCommand(deck(`.include ${put("p.lib", ".model x\n+ d_process(process_file=\"x\")\n")}`), run)).toMatch(/line 1: d_process/);
    expect(includedCommand(deck(".include $QIXI_NOT_SET/x.lib"), run)).toMatch(/without a variable/);
    expect(includedCommand(deck(`.include ${lib}`), run)).toMatch(/isn't a file/);
  });

  it("are found from a folder met later, and files that include each other end", () => {
    put("sub/late.lib", "*#shell touch ran\n");
    put("sub/a.lib", ".include b.lib\n");
    put("sub/b.lib", ".include a.lib\n");
    expect(includedCommand(deck(`.include ${join(lib, "sub/a.lib")}`), run)).toBeUndefined();
    expect(includedCommand(deck(`.include late.lib\n.include ${join(lib, "sub/a.lib")}`), run)).toMatch(/late\.lib, line 1/);
  });
});

const ngspice = await findNgspice();
describe.skipIf(!ngspice.available)("with ngspice", () => {
  it.each(bad)("neither way of running reaches %s", async (_n, text) => {
    const f = put("bad.lib", text);
    const r = await runDeckIn(deck(`.include ${f}`), run);
    expect(r).toMatchObject({ plots: [], crashed: expect.stringMatching(/bad\.lib, line/) });
    await expect(runNgspice(deck(`.include ${f}`), [["op"]])).rejects.toThrow(/bad\.lib, line/);
    expect(existsSync(ran)).toBe(false);
  });
  it("a good file still runs", async () => {
    const f = put("good.lib", good);
    const r = await runNgspice(deck(`.include ${f}\nX1 a 0 m`), [["op"]]);
    expect(r.plots).toHaveLength(1);
  });
});
