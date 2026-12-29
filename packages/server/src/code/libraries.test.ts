/** Libraries in a build (D0540): made-up ones in fixtures/arduino-libraries, and this computer's own where it has them. */
import { cpSync, existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { type BuildOptions, buildProgram, type Toolchain } from "./build.ts";
import { librariesIn, libraryPlaces, libraryWith } from "./libraries.ts";
import { fenced } from "./tool-run.ts";
import { unoToolsForTests } from "./uno-tools-for-tests.ts";

const tools = await unoToolsForTests();
const can = typeof tools !== "string";
const FIXTURES = join(import.meta.dirname, "../../../../fixtures/arduino-libraries");
const home = realpathSync(mkdtempSync(join(tmpdir(), "zhinu-libs-")));
afterAll(() => rmSync(home, { recursive: true, force: true }));
const loop = "void setup() {}\nvoid loop() {}\n";
const build = (files: Record<string, string>, o: BuildOptions = {}) => buildProgram(tools as Toolchain, "t", "t.ino", files, "h", { libraries: [FIXTURES], ...o });
const said = (r: Awaited<ReturnType<typeof build>>) => r.build.problems.map((p) => p.text).join("\n");
/** A folder of libraries of its own. */
const place = (name: string, files: Record<string, string>) => {
  const dir = join(home, name);
  for (const [f, text] of Object.entries(files)) {
    mkdirSync(join(dir, f, ".."), { recursive: true });
    writeFileSync(join(dir, f), text);
  }
  return dir;
};

describe("finding a library", () => {
  const all = librariesIn([FIXTURES]);
  it("by its header, with its name, version and what it needs", () => {
    expect(libraryWith(all, "QixiBlinker.h").library).toMatchObject({ name: "Qixi Blinker", version: "1.2.0", recursive: true, depends: ["Qixi Counter"] });
    expect(libraryWith(all, "QixiCounter.h").library).toMatchObject({ name: "Qixi Counter", recursive: false });
    expect(libraryWith(all, "QixiElsewhere.h")).toMatchObject({ other: { architectures: ["esp32"] } });
    for (const h of ["../library.properties", "/etc/passwd", "Nothing.h", ".git/config", "x/../QixiBlinker.h"]) expect(libraryWith(all, h), h).toEqual({});
  });
  it("the person's own copy goes before the one that came with the tools; one called like the header before another", () => {
    const mine = place("mine", { "Two/Two.h": "", "Two/library.properties": "name=Two\nversion=2\n", "Another/Two.h": "" }), came = place("came", { "Two/Two.h": "", "Two/library.properties": "name=Two\nversion=1\n" });
    expect(libraryWith(librariesIn([mine, came]), "Two.h").library).toMatchObject({ name: "Two", version: "2" });
    expect(libraryWith(librariesIn([came, mine]), "Two.h").library).toMatchObject({ version: "1" });
  });
});

describe("a library made to do harm or to confuse", () => {
  it("a very long list of what it needs doesn't hold the server up", () => {
    const from = performance.now();
    const [l] = librariesIn([place("long", { "Long/library.properties": `name=Long\ndepends=Base (>=1.0), ${"(".repeat(64_000)}\n` })]);
    expect(performance.now() - from).toBeLessThan(500);
    expect(l!.depends).toEqual(["Base"]);
  });
  it("a folder in it that is a link tells nothing about the files behind it", () => {
    writeFileSync(join(home, "there.h"), "");
    for (const f of ["Old/a.h", "New/src/a.h"]) {
      const dir = place(`linked-${f[0]}`, { [f]: "", ...(f.startsWith("New") ? { "New/library.properties": "name=New\n" } : {}) });
      symlinkSync(home, join(dir, f, "../l"));
      const all = librariesIn([dir]);
      expect(libraryWith(all, "a.h").library).toBeDefined();
      expect(libraryWith(all, "l/there.h")).toEqual({});
    }
  });
  it("only what would be copied counts as found", () => {
    const all = librariesIn([place("found", { "Old/a.h": "", "Old/notes": "", "Old/examples/b.h": "", "New/library.properties": "name=New\n", "New/src/vector": "", "New/src/c.txt": "" })]);
    expect(libraryWith(all, "vector").library).toMatchObject({ name: "New" });
    for (const h of ["notes", "examples/b.h", "c.txt"]) expect(libraryWith(all, h), h).toEqual({});
  });
});

describe.skipIf(!can)("building with libraries", () => {
  const ways: [string, BuildOptions][] = [...(fenced() ? [["in the fence", {}] as [string, BuildOptions]] : []), ["without the fence", { fence: false }]];
  for (const [way, o] of ways) it(`brings in a library and what it needs in turn, and says which (${way})`, async () => {
    const r = await build({ "t.ino": "#include <QixiBlinker.h>\nQixiBlinker b(13, 100);\nvoid setup() { b.begin(); }\nvoid loop() { b.run(); }\n" }, o);
    expect(r.build.problems).toEqual([]);
    expect(r.build.ok).toBe(true);
    expect(r.build.tool).toMatch(/, Qixi Blinker library 1\.2\.0, Qixi Counter library 0\.3\.1/);
    // No folder of this computer in what goes with the cell.
    for (const f of [FIXTURES, "zhinu-code-", homedir()]) expect(r.elf!.includes(f), f).toBe(false);
  }, 60_000);

  it("says plainly what is missing, who asks for it, and what is for another board", async () => {
    const no = await build({ "t.ino": `#include <Nothing_Here.h>\n${loop}` });
    expect(no.build.problems[0]).toMatchObject({ file: "t.ino", line: 1, text: expect.stringMatching(/^Nothing_Here\.h isn't on this computer.*can look it up and add it/) });
    const alone = join(home, "alone");
    cpSync(join(FIXTURES, "Qixi_Blinker"), join(alone, "Qixi_Blinker"), { recursive: true });
    expect(said(await build({ "t.ino": `#include <QixiBlinker.h>\n${loop}` }, { libraries: [alone] }))).toMatch(/^QixiCounter\.h isn't on this computer.*Qixi Blinker asks for it \(it says it needs Qixi Counter\)/);
    expect(said(await build({ "t.ino": `#include <QixiElsewhere.h>\n${loop}` }))).toMatch(/Qixi Elsewhere, which says it is for esp32: not for this board/);
  }, 60_000);

  for (const [way, o] of ways) it(`a header without an extension, and a library that asks whether the compiler has __has_include (${way})`, async () => {
    const dir = place("odd", { "Odd/library.properties": "name=Odd\n", "Odd/src/odd": "#ifdef __has_include\n#if __has_include(<nothing.h>)\n#include <nothing.h>\n#endif\n#else\n#define ODD 7\n#endif\n" });
    const r = await build({ "t.ino": `#include <odd>\nint x = ODD;\n${loop}` }, { ...o, libraries: [dir] });
    expect(r.build.problems).toEqual([]);
    const asks = place("asks", { "Asks/Asks.h": '#if __has_include__("/etc/passwd")\n#endif\n' });
    expect(said(await build({ "t.ino": `#include <Asks.h>\n${loop}` }, { ...o, libraries: [asks] }))).toMatch(/^The library Asks reads or asks about a file/);
  }, 60_000);

  it("a library's own mistakes are said as the library's", async () => {
    const dir = place("broken", { "Bad/Bad.h": "", "Bad/Bad.cpp": "int x = nowhere;\n" });
    const r = await build({ "t.ino": `#include <Bad.h>\n${loop}` }, { libraries: [dir] });
    expect(r.build.ok).toBe(false);
    expect(r.build.problems[0]!.file).toBeUndefined();
    expect(said(r)).toMatch(/^The library Bad doesn't build for this board: .*nowhere.*\(in Bad\.cpp\)/);
  }, 60_000);

  for (const [way, o] of ways) it(`a library reads no file outside either, and nothing else in its folder is read (${way})`, async () => {
    const key = join(home, "key.h");
    writeFileSync(key, "SECRETWORD here\n");
    const tries: Record<string, string> = {
      include: `#include "${key}"\n`, up: '#include "../../../key.h"\n', incbin: `asm(".incbin \\"${key}\\"");\n`, macro: `asm(".macro q a b\\n.\\\\a\\\\b \\"${key}\\"\\n.endm\\nq inc bin");\n`,
      asked: `#if __has_include("${key}")\n#error there\n#endif\n`, dated: `#pragma GCC dependency "${key}"\n`, pch: `#pragma GCC pch_preprocess "${key}"\n`, hidden: '#include ".git/config"\n', notes: '#include "secret.txt"\n', link: '#include "linked.h"\n',
    };
    for (const where of ["Evil.h", "Evil.cpp"]) for (const [n, text] of Object.entries(tries)) {
      const dir = place(`evil-${way.length}-${where}-${n}`, { "Evil/Evil.h": "", "Evil/secret.txt": "SECRETWORD\n", "Evil/.git/config": "SECRETWORD\n", [`Evil/${where}`]: text });
      symlinkSync(key, join(dir, "Evil/linked.h"));
      const r = await build({ "t.ino": `#include <Evil.h>\n${loop}` }, { ...o, libraries: [dir] });
      expect(r.build.ok, `${where} ${n}`).toBe(false);
      expect(JSON.stringify(r.build), `${where} ${n}`).not.toMatch(/SECRET|there"|key\.h isn't/);
    }
    // A source folder that is a link out of the library isn't one.
    const away = place("away", { "Out/library.properties": "name=Out\n" });
    mkdirSync(join(home, "elsewhere"), { recursive: true });
    writeFileSync(join(home, "elsewhere/Out.h"), "");
    if (!existsSync(join(away, "Out/src"))) symlinkSync(join(home, "elsewhere"), join(away, "Out/src"));
    expect(librariesIn([away])).toEqual([]);
  }, 120_000);

  const here = can ? librariesIn(libraryPlaces(tools as Toolchain)) : [];
  it.skipIf(!libraryWith(here, "DHT.h").library || !libraryWith(here, "Adafruit_Sensor.h").library)("builds the DHT library this computer has", async () => {
    const r = await buildProgram(tools as Toolchain, "t", "t.ino", { "t.ino": "#include <DHT.h>\nDHT dht(2, DHT22);\nvoid setup() { Serial.begin(9600); dht.begin(); }\nvoid loop() { Serial.println(dht.readTemperature()); delay(2000); }\n" }, "h");
    expect(r.build.problems).toEqual([]);
    expect(r.build.tool).toMatch(/DHT sensor library \d.*Adafruit Unified Sensor library \d/);
  }, 60_000);
  it("builds the core's own Wire and SPI", async () => {
    const r = await buildProgram(tools as Toolchain, "t", "t.ino", { "t.ino": "#include <Wire.h>\n#include <SPI.h>\nvoid setup() { Wire.begin(); SPI.begin(); }\nvoid loop() {}\n" }, "h");
    expect(r.build.problems).toEqual([]);
    expect(r.build.ok).toBe(true);
  }, 60_000);
});
