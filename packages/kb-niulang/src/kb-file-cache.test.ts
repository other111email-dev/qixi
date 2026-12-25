/**
 * /kb-file/ answers for the browser's cache (batch 41 m1, F27, Niulang 0238): an ETag on every file and 304 when it
 * matches; a mesh asked for by its STEP hash cacheable for good only when the file is that hash's mesh, so a changed
 * STEP (another hash, another address) never shows an old shape.
 */
import { appendFileSync, mkdirSync, mkdtempSync, rmSync, statSync, truncateSync, utimesSync, writeFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import { connect } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { encodeStepMesh } from "@qixi/step";
import { setRacyWindowMs } from "@zhinu/kb-host";
import { sendKbFile, kbFile } from "./server.ts";

let dir: string, server: Server, base: string, racyWas: number;
/** Runs right after an answer has begun, before the file's bytes have gone out. */
let meanwhile: (() => void) | undefined;
const mesh = (hash: string) => encodeStepMesh({ success: true, root: { name: "", meshes: [0], children: [] }, meshes: [{ name: "", attributes: { position: { array: [0, 0, 0, 1, 0, 0, 0, 1, 0] } }, index: { array: [0, 1, 2] }, brep_faces: [{ first: 0, last: 0 }] }] }, hash);

/** Two requests for one file on one connection, as the bytes that come back: a client like fetch hides bytes too many. */
const raw = (path: string) =>
  new Promise<string>((ok, fail) => {
    const at = new URL(`${base}/${path}`);
    const get = (more: string) => `GET ${at.pathname} HTTP/1.1\r\nHost: x\r\n${more}\r\n`;
    const s = connect(Number(at.port), at.hostname, () => s.write(get("") + get("Connection: close\r\n")));
    let got = "";
    s.on("data", (d) => { got += d.toString("latin1"); }).on("close", () => ok(got)).on("error", fail);
  });

beforeAll(async () => {
  // The files here are written a moment before they are asked for: inside the racy window (fx4), whose own test sets it back.
  racyWas = setRacyWindowMs(0);
  dir = mkdtempSync(join(tmpdir(), "kb-file-cache-"));
  mkdirSync(join(dir, "part"), { recursive: true });
  writeFileSync(join(dir, "part/body.step"), "ISO-10303-21;");
  writeFileSync(join(dir, "part/body.step.mesh"), mesh("aaaaaaaaaaaaaaaa"));
  server = createServer((req, res) => {
    const abs = kbFile(dir, new URL(req.url ?? "/", "http://x").pathname.slice("/kb-file/".length));
    if (!abs) return void res.writeHead(404).end();
    sendKbFile(req, res, abs);
    meanwhile?.();
    meanwhile = undefined;
  });
  await new Promise<void>((ok) => server.listen(0, "127.0.0.1", ok));
  base = `http://127.0.0.1:${(server.address() as { port: number }).port}/kb-file`;
});
afterAll(async () => {
  setRacyWindowMs(racyWas);
  await new Promise((ok) => server.close(ok));
  rmSync(dir, { recursive: true, force: true });
});

describe("/kb-file/ caching", () => {
  it("a mesh by its own hash: cacheable for good, with an ETag", async () => {
    const r = await fetch(`${base}/part/body.step.mesh?v=aaaaaaaaaaaaaaaa`);
    expect(r.status).toBe(200);
    expect(r.headers.get("cache-control")).toBe("private, max-age=31536000, immutable");
    expect(r.headers.get("etag")).toMatch(/^W\/"/);
    expect(new Uint8Array(await r.arrayBuffer())).toEqual(mesh("aaaaaaaaaaaaaaaa"));
  });

  it("a mesh asked for by another hash (the STEP changed, the mesh not yet made again): checked every time", async () => {
    const r = await fetch(`${base}/part/body.step.mesh?v=bbbbbbbbbbbbbbbb`);
    expect(r.status).toBe(200);
    expect(r.headers.get("cache-control")).toBe("no-cache");
  });

  it("any file: 304 for a matching ETag, the file again once it changed", async () => {
    const first = await fetch(`${base}/part/body.step`);
    expect(first.headers.get("cache-control")).toBe("no-cache");
    const tag = first.headers.get("etag")!;
    const again = await fetch(`${base}/part/body.step`, { headers: { "if-none-match": tag } });
    expect(again.status).toBe(304);
    writeFileSync(join(dir, "part/body.step"), "ISO-10303-21; changed");
    const later = new Date(Date.now() + 5000);
    utimesSync(join(dir, "part/body.step"), later, later);
    const changed = await fetch(`${base}/part/body.step`, { headers: { "if-none-match": tag } });
    expect(changed.status).toBe(200);
    expect(await changed.text()).toBe("ISO-10303-21; changed");
  });

  // Batch 46: the size was read first and the file a moment later, so more bytes went out than announced and the next
  // answer on that connection was unreadable (seen on GitHub: "Response does not match the HTTP/1.1 protocol").
  it("a file that grows while it is sent: as long as announced, and the connection still works", async () => {
    const p = join(dir, "part/grows.step");
    writeFileSync(p, "ISO-10303-21;");
    meanwhile = () => appendFileSync(p, " changed");
    const got = await raw("part/grows.step");
    expect(got).toMatch(/^HTTP\/1\.1 200 [\s\S]*\r\n\r\nISO-10303-21;HTTP\/1\.1 200 /); // the next answer right after the 13 bytes announced
    expect(got).toMatch(/\r\n\r\nISO-10303-21; changed$/);
  });

  it("a file that shrinks while it is sent: the answer fails at once instead of waiting for the rest", async () => {
    const p = join(dir, "part/shrinks.step");
    writeFileSync(p, "ISO-10303-21; a longer file");
    meanwhile = () => truncateSync(p, 5);
    const got = await raw("part/shrinks.step");
    expect(got.match(/HTTP\/1\.1/g)).toHaveLength(1); // closed: the next answer isn't taken for the rest of this file
    expect(await (await fetch(`${base}/part/shrinks.step`)).text()).toBe("ISO-1");
  });

  it("an empty file", async () => {
    writeFileSync(join(dir, "part/empty.step"), "");
    const r = await fetch(`${base}/part/empty.step`);
    expect(r.status).toBe(200);
    expect(await r.text()).toBe("");
  });

  it("a file rewritten with the same size and its time put back: a new ETag, not a stale 304 (batch 41 rn)", async () => {
    const p = join(dir, "part/same.step");
    writeFileSync(p, "ISO-10303-21; AAAA");
    const t = new Date(Math.floor(Date.now() / 1000) * 1000 - 10_000);
    utimesSync(p, t, t);
    const tag = (await fetch(`${base}/part/same.step`)).headers.get("etag")!;
    await new Promise((ok) => setTimeout(ok, 5)); // the change time moves on
    writeFileSync(p, "ISO-10303-21; BBBB");
    utimesSync(p, t, t);
    const again = await fetch(`${base}/part/same.step`, { headers: { "if-none-match": tag } });
    expect(again.status).toBe(200);
    expect(await again.text()).toBe("ISO-10303-21; BBBB");
  });

  // File times move in clock ticks (4 ms here), so a same-size rewrite in the tick of the write before keeps every
  // stamp; a file that new is never answered 304, whatever ETag the browser holds.
  it("a file changed in the last 2 s is sent whole, never a 304 (git's racy rule, batch 41 fx4)", async () => {
    setRacyWindowMs(racyWas);
    try {
      const p = join(dir, "part/tick.step");
      writeFileSync(p, "ISO-10303-21; AAAA");
      const tag = (await fetch(`${base}/part/tick.step`)).headers.get("etag")!;
      expect(tag).toMatch(/^W\//);
      const again = await fetch(`${base}/part/tick.step`, { headers: { "if-none-match": tag } });
      expect(again.status).toBe(200);
      expect(again.headers.get("etag")).not.toBe(tag);
    } finally {
      setRacyWindowMs(0);
    }
  });
});
