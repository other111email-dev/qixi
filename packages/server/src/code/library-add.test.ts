/** Adding an Arduino library (D0540), from a stand-in for Arduino's server on this computer. Nothing here uses the network. */
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { gzipSync } from "node:zlib";
import { type Actor, type ArduinoMethods, missingLibrary } from "@zhinu/core";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { METHOD_ACCESS } from "../access/methods.ts";
import { writeZip } from "../zip.ts";
import { newer, readList } from "./library-list.ts";
import { ArduinoLibraries, type DownloadCard, unpackLibrary } from "./library-add.ts";

const ann: Actor = { kind: "human", id: "Ann" }, agent: Actor = { kind: "agent", id: "a", model: "test-model", provider: "none", onBehalfOf: "Ann" };
const text = (s: string) => new TextEncoder().encode(s);
const zipOf = (files: Record<string, string>) => writeZip(Object.entries(files).map(([name, t]) => ({ name, data: text(t) })));
const good = (n: string, more: Record<string, string> = {}) => zipOf({ [`${n}-1/library.properties`]: `name=${n}\nversion=1.0.0\n`, [`${n}-1/src/${n}.h`]: "#pragma once\n", ...more });

const served = new Map<string, Buffer | { redirect: string } | { gzip: Buffer }>();
const asked: string[] = [];
let server: Server, base: string, home: string, at: ArduinoLibraries;
const rows: Record<string, unknown>[] = [];
/** Puts a library into the stand-in's list; `row` changes what the list says of it. */
function offer(name: string, zip: Buffer, row: Record<string, unknown> = {}) {
  const path = `/libraries/x/${name.replace(/ /g, "_")}-${String(row["version"] ?? "1.0.0")}.zip`;
  served.set(path, zip);
  rows.push({ name, version: "1.0.0", author: "Ann <ann@example.org>", sentence: `About ${name}`, architectures: ["*"], types: ["Contributed"], url: `https://downloads.arduino.cc${path}`, size: zip.length, checksum: `SHA-256:${createHash("sha256").update(zip).digest("hex")}`, ...row });
}
/** What the person was asked, and what they say. */
const cards: DownloadCard[] = [];
let answer: () => void | Promise<void> = () => { throw new Error("said no"); };
const libs = () => join(home, "Arduino/libraries");
const there = () => (existsSync(libs()) ? readdirSync(libs()).sort() : []);
const call = <M extends keyof ArduinoMethods>(m: M, p: ArduinoMethods[M]["params"], actor: Actor = ann) => (async () => at.handlers({ ask: async (_, card) => (cards.push(card), answer()) })[m](p, { actor }))();
const getList = () => (served.set("/libraries/library_index.json.gz", gzipSync(JSON.stringify({ libraries: rows }))), call("arduino.getList", {}));

beforeAll(async () => {
  server = createServer((q, a) => {
    asked.push(q.url!);
    a.setHeader("connection", "close"); // a kept one may be closed just as the next request takes it
    const x = served.get(q.url!);
    if (!x) a.writeHead(404).end();
    else if ("redirect" in x) a.writeHead(302, { location: x.redirect }).end();
    else if ("gzip" in x) a.writeHead(200, { "content-encoding": "gzip" }).end(x.gzip);
    else a.end(x);
  }).listen(0, "127.0.0.1");
  await new Promise((r) => server.once("listening", r));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(() => void server.close());
beforeEach(() => {
  served.clear();
  asked.length = rows.length = cards.length = 0;
  answer = () => { throw new Error("said no"); };
  home = mkdtempSync(join(tmpdir(), "zhinu-add-"));
  at = new ArduinoLibraries({ base, book: join(home, "Arduino"), lists: [join(home, "cache/library_index.json")] });
  return () => rmSync(home, { recursive: true, force: true });
});

describe("adding an Arduino library", () => {
  it("looks up, says who made it, its licence and size and what comes with it, and adds all of it", async () => {
    offer("Sensor kit", good("Sensor_kit"), { dependencies: [{ name: "Base" }], license: "MIT" });
    offer("Base", good("Base"));
    offer("Sensor kit", good("Sensor_kit"), { version: "0.9.0" });
    offer("Elsewhere Sensor kit", good("E"), { architectures: ["esp32"] });
    expect(await call("arduino.find", { query: "sensor" })).toMatchObject({ rows: [], into: libs() });
    expect(asked).toEqual([]); // looking uses no network
    expect(await getList()).toMatchObject({ count: 2 });
    const f = await call("arduino.find", { header: "Sensor_kit.h" });
    expect(f.rows).toHaveLength(1);
    expect(f.rows[0]).toMatchObject({ name: "Sensor kit", version: "1.0.0", author: "Ann", license: "MIT", needs: [{ name: "Base" }], unknown: [] });
    expect(f.rows[0]!.needs[0]!.license).toBeUndefined();
    expect(there()).toEqual([]);
    expect(await call("arduino.add", { name: "Sensor kit", version: "1.0.0" })).toEqual({ added: [{ name: "Sensor kit", version: "1.0.0" }, { name: "Base", version: "1.0.0" }], into: libs() });
    expect(there()).toEqual(["Base", "Sensor_kit"]);
    expect(readFileSync(join(libs(), "Base/src/Base.h"), "utf8")).toBe("#pragma once\n");
    await expect(call("arduino.add", { name: "Base", version: "1.0.0" })).rejects.toThrow(/in the Arduino folder already \(1\.0\.0\)/);
  });

  it("an agent's download waits for the person, who reads what it is and why; only the owner may ask", async () => {
    offer("Sensor kit", good("Sensor_kit"), { dependencies: [{ name: "Base" }], license: "MIT" });
    offer("Base", good("Base"));
    await getList();
    asked.length = 0;
    const p = { name: "Sensor kit", version: "1.0.0" };
    await expect(call("arduino.add", p, agent)).rejects.toThrow(/Say why/);
    await expect(call("arduino.add", { ...p, version: "0.1", why: "x" }, agent)).rejects.toThrow(/has Sensor kit 1\.0\.0, not 0\.1/);
    expect(cards).toEqual([]);
    await expect(call("arduino.add", { ...p, why: "The program reads this sensor" }, agent)).rejects.toThrow("said no");
    await expect(call("arduino.getList", { why: "To look" }, agent)).rejects.toThrow("said no");
    expect(asked).toEqual([]); // nothing was fetched
    expect(cards[0]).toMatchObject({ title: "Add the Arduino library Sensor kit 1.0.0", reason: "The program reads this sensor" });
    expect(cards[0]!.detail).toMatch(/^Author: Ann\nLicence: MIT\nSize: 1 KB\n\nBrings with it, because it needs it: Base 1\.0\.0\nAuthor: Ann\nLicence: not said in the list\nSize: 1 KB\n/);
    // What it brings changes while the person reads: their yes was for something else.
    answer = async () => {
      offer("More", good("More"));
      rows[1]!["dependencies"] = [{ name: "More" }];
      await new Promise((r) => setTimeout(r, 20));
      await getList();
    };
    await expect(call("arduino.add", { ...p, why: "x" }, agent)).rejects.toThrow(/changed since the person was asked/);
    expect(there()).toEqual([]);
    // The same name and version, but another file.
    answer = async () => {
      rows[1]!["checksum"] = `SHA-256:${"0".repeat(64)}`;
      await new Promise((r) => setTimeout(r, 20));
      await getList();
    };
    const sum = rows[1]!["checksum"];
    await expect(call("arduino.add", { ...p, why: "x" }, agent)).rejects.toThrow(/changed since the person was asked/);
    rows[1]!["checksum"] = sum;
    await getList();
    // What can't be added anyway isn't asked about.
    cards.length = 0;
    mkdirSync(libs(), { recursive: true });
    writeFileSync(join(libs(), "Base"), "not a library");
    await expect(call("arduino.add", { ...p, why: "x" }, agent)).rejects.toThrow(/something else at .*Base/);
    expect(cards).toEqual([]);
    rmSync(join(libs(), "Base"));
    answer = () => undefined;
    expect(await call("arduino.add", { ...p, why: "x" }, agent)).toMatchObject({ added: [{ name: "Sensor kit" }, { name: "Base" }, { name: "More" }] });
    expect([METHOD_ACCESS["arduino.add"], METHOD_ACCESS["arduino.getList"], METHOD_ACCESS["arduino.find"]]).toEqual(["owner", "owner", "owner"]);
  });

  it("one that isn't what the list says, or could write elsewhere, leaves nothing behind, nor what it needs", async () => {
    const wrong = createHash("sha256").update("other").digest("hex");
    offer("Base", good("Base"));
    offer("Changed", good("Changed"), { checksum: `SHA-256:${wrong}`, dependencies: [{ name: "Base" }] });
    offer("Longer", good("Longer"), { size: 10 });
    offer("Up", good("Up", { "Up-1/../../../out.h": "x" }), { dependencies: [{ name: "Base" }] });
    offer("Two", good("Two", { "Other/x.h": "x" }));
    offer("Moved", good("Moved"));
    offer("Weak", good("Weak"), { checksum: "MD5:00" });
    await getList();
    served.set("/libraries/x/Moved-1.0.0.zip", { redirect: `${base}/libraries/x/Base-1.0.0.zip` });
    const no = (name: string) => expect(call("arduino.add", { name, version: "1.0.0" }), name).rejects;
    await no("Changed").toThrow(/isn't what Arduino's list says/);
    await no("Longer").toThrow(/bigger than it should be/);
    await no("Up").toThrow(/can't be unpacked safely/);
    await no("Two").toThrow(/more than one folder/);
    await no("Moved").toThrow(/Couldn't get it/);
    await no("Weak").toThrow(/no library "Weak"/); // no SHA-256: not offered
    expect(there()).toEqual([]);
    expect(existsSync(join(home, "out.h"))).toBe(false);
  });

  it("writes over nothing, and offline says so", async () => {
    offer("Base", good("Base"));
    offer("Gone", good("Gone"));
    await getList();
    mkdirSync(join(libs(), "Base"), { recursive: true });
    writeFileSync(join(libs(), "Base/mine.txt"), "mine");
    rmSync(join(libs(), "Base/library.properties"), { force: true });
    writeFileSync(join(libs(), "Base/library.properties"), "name=My own\n");
    await expect(call("arduino.add", { name: "Base", version: "1.0.0" })).rejects.toThrow(/something else at/);
    expect(readdirSync(join(libs(), "Base")).sort()).toEqual(["library.properties", "mine.txt"]);
    at = new ArduinoLibraries({ base: "http://127.0.0.1:9", book: join(home, "Arduino"), lists: [join(home, "cache/library_index.json")] });
    expect((await call("arduino.find", { query: "gone" })).rows).toHaveLength(1);
    await expect(call("arduino.add", { name: "Gone", version: "1.0.0" })).rejects.toThrow(/Are you online\? Everything else works/);
    await expect(call("arduino.getList", {})).rejects.toThrow(/Are you online/);
  });

  it("an archive with a link, a far too big file or no library in it is refused", () => {
    const link = Buffer.from(good("L", { "L-1/src/away": "/etc/passwd" }));
    // The last file's Unix mode in the central directory (APPNOTE 4.4.15): a symbolic link.
    link.writeUInt32LE(0o120777 * 65536, link.lastIndexOf(Buffer.from([0x50, 0x4b, 1, 2])) + 38);
    expect(() => unpackLibrary(link)).toThrow(/a link/);
    expect(() => unpackLibrary(zipOf({ "N/readme.txt": "x" }))).toThrow(/isn't an Arduino library/);
    expect(() => unpackLibrary(writeZip([{ name: "B/library.properties", data: text("name=B") }, { name: "B/zeros.h", data: new Uint8Array(257 << 20) }]))).toThrow();
    for (const n of ["/abs/x.h", "B/C:/x.h", "B/a\\b.h", "B/x.h ", "B//x.h"]) expect(() => unpackLibrary(zipOf({ [n]: "x" })), n).toThrow();
  });

  it("no author passes for more than an author", async () => {
    offer("K", good("K"), { author: `Arduino\u202e, licence MIT, 12 KB\n${" ".repeat(60)}\u2800\u3164\u00a0\u{e0041}Licence: MIT` });
    await getList();
    await expect(call("arduino.add", { name: "K", version: "1.0.0", why: `a\u202eb\n${" ".repeat(60)}Licence: MIT` }, agent)).rejects.toThrow("said no");
    expect(cards[0]!.detail.split("\n").slice(0, 3)).toEqual(["Author: Arduino , licence MIT, 12 KB Licence: MIT", "Licence: not said in the list", "Size: 1 KB"]);
    expect(cards[0]!.reason).toBe("a b Licence: MIT");
  });

  it("offers the newest release; a pre-release only where there is no other", () => {
    expect([newer("2.0.0", "2.0.0-beta.1"), newer("2.0.0-beta.1", "2.0.0"), newer("2.0.0-beta.10", "2.0.0-beta.2"), newer("1.10.0", "1.9.0"), newer("1.0.0+b", "1.0.0")]).toEqual([true, false, true, true, false]);
    for (const order of [["2.0.0-beta.1", "1.5.0", "3.0.0-rc.1"], ["3.0.0-rc.1", "2.0.0-beta.1", "1.5.0"]]) {
      rows.length = 0;
      for (const version of order) offer("Two", good("Two"), { version });
      expect(readList(JSON.stringify({ libraries: rows })).get("Two")!.version).toBe("1.5.0");
      expect(readList(JSON.stringify({ libraries: rows.filter((r) => r["version"] !== "1.5.0") })).get("Two")!.version).toBe("3.0.0-rc.1");
    }
  });

  it("takes the list unpacked too, refuses two that would share a folder, and names Windows keeps", async () => {
    offer("A B", good("A_B"), { dependencies: [{ name: "A+B" }] });
    offer("A+B", good("A_B"));
    served.set("/libraries/library_index.json.gz", Buffer.from(JSON.stringify({ libraries: rows })));
    expect(await call("arduino.getList", {})).toMatchObject({ count: 2 });
    // Packed for the way: what arrives is unpacked, and may be as big as the list itself (41 MB in 2026).
    served.set("/libraries/library_index.json.gz", { gzip: gzipSync(Buffer.concat([Buffer.from(JSON.stringify({ libraries: rows })), Buffer.alloc(41 << 20, " ")])) });
    expect(await call("arduino.getList", {})).toMatchObject({ count: 2 });
    asked.length = 0;
    await expect(call("arduino.add", { name: "A B", version: "1.0.0" })).rejects.toThrow(/same folder/);
    expect(asked).toEqual([]);
    expect(() => unpackLibrary(good("K", { "K-1/src/aux.h": "" }))).toThrow(/Windows keeps/);
  });

  it("the build's words say what to look up", () => {
    expect(missingLibrary("Foo.h isn't on this computer: not in … Foo Lib asks for it (it says it needs Base, Other Kit). \"Add")).toEqual({ header: "Foo.h", needs: ["Base", "Other Kit"] });
    expect(missingLibrary("x was not declared")).toBeUndefined();
  });
});
