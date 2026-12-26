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
import { ArduinoLibraries, unpackLibrary } from "./library-add.ts";

const ann: Actor = { kind: "human", id: "Ann" }, agent: Actor = { kind: "agent", id: "a", model: "test-model", provider: "none", onBehalfOf: "Ann" };
const text = (s: string) => new TextEncoder().encode(s);
const zipOf = (files: Record<string, string>) => writeZip(Object.entries(files).map(([name, t]) => ({ name, data: text(t) })));
const good = (n: string, more: Record<string, string> = {}) => zipOf({ [`${n}-1/library.properties`]: `name=${n}\nversion=1.0.0\n`, [`${n}-1/src/${n}.h`]: "#pragma once\n", ...more });

const served = new Map<string, Buffer | { redirect: string }>();
const asked: string[] = [];
let server: Server, base: string, home: string, at: ArduinoLibraries;
const rows: Record<string, unknown>[] = [];
/** Puts a library into the stand-in's list; `row` changes what the list says of it. */
function offer(name: string, zip: Buffer, row: Record<string, unknown> = {}) {
  const path = `/libraries/x/${name.replace(/ /g, "_")}-${String(row["version"] ?? "1.0.0")}.zip`;
  served.set(path, zip);
  rows.push({ name, version: "1.0.0", author: "Ann <ann@example.org>", sentence: `About ${name}`, architectures: ["*"], types: ["Contributed"], url: `https://downloads.arduino.cc${path}`, size: zip.length, checksum: `SHA-256:${createHash("sha256").update(zip).digest("hex")}`, ...row });
}
const libs = () => join(home, "Arduino/libraries");
const there = () => (existsSync(libs()) ? readdirSync(libs()).sort() : []);
const call = <M extends keyof ArduinoMethods>(m: M, p: ArduinoMethods[M]["params"], actor: Actor = ann) => (async () => at.handlers()[m](p, { actor }))();
const getList = () => (served.set("/libraries/library_index.json.gz", gzipSync(JSON.stringify({ libraries: rows }))), call("arduino.getList", {}));

beforeAll(async () => {
  server = createServer((q, a) => {
    asked.push(q.url!);
    const x = served.get(q.url!);
    if (!x) a.writeHead(404).end();
    else if ("redirect" in x) a.writeHead(302, { location: x.redirect }).end();
    else a.end(x);
  }).listen(0, "127.0.0.1");
  await new Promise((r) => server.once("listening", r));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(() => void server.close());
beforeEach(() => {
  served.clear();
  asked.length = rows.length = 0;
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
    await expect(call("arduino.add", { name: "Base", version: "1.0.0" })).rejects.toThrow(/in your Arduino folder already \(1\.0\.0\)/);
  });

  it("no agent downloads anything; only the owner may ask", async () => {
    offer("Base", good("Base"));
    await getList();
    asked.length = 0;
    await expect(call("arduino.getList", {}, agent)).rejects.toThrow(/Only a person/);
    await expect(call("arduino.add", { name: "Base", version: "1.0.0" }, agent)).rejects.toThrow(/Only a person/);
    expect(asked).toEqual([]);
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

  it("the build's words say what to look up", () => {
    expect(missingLibrary("Foo.h isn't on this computer: not in … Foo Lib asks for it (it says it needs Base, Other Kit). \"Add")).toEqual({ header: "Foo.h", needs: ["Base", "Other Kit"] });
    expect(missingLibrary("x was not declared")).toBeUndefined();
  });
});
