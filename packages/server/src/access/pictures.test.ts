/** An account's picture (Qixi Q0300): what is taken for one, from where, and that it goes with the account. */
import { mkdtempSync, readdirSync, statSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, expect, it } from "vitest";
import { writeAccounts } from "./accounts.ts";
import { GITHUB_PICTURES, keepPicture, pictureType, PICTURES_DIR, pictureUrl, readPicture } from "./pictures.ts";
import { PICTURE } from "./stand-in-services.ts";

const ID = "11111111-2222-3333-4444-555555555555", answers: Record<string, (r: import("node:http").ServerResponse) => void> = {};
const http = createServer((q, r) => (answers[q.url!] ?? ((x) => x.writeHead(404).end()))(r));
let base = "";
beforeAll(async () => {
  await new Promise<void>((ok) => http.listen(0, "127.0.0.1", ok));
  base = `http://127.0.0.1:${(http.address() as AddressInfo).port}`;
});
afterAll(() => void http.close());
const jpeg = (w: number, h: number) => Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 4, 0, 0, 0xff, 0xc0, 0, 11, 8, h >> 8, h & 255, w >> 8, w & 255, 1, 1, 0x11, 0]);
const png = (w: number, h: number) => {
  const b = Buffer.from(PICTURE);
  b.writeUInt32BE(w, 16);
  b.writeUInt32BE(h, 20);
  return b;
};

it("a small PNG or JPEG by its own bytes, and nothing else", () => {
  expect(pictureType(PICTURE)).toEqual({ type: "image/png", width: 1, height: 1 });
  expect(pictureType(jpeg(160, 120))).toEqual({ type: "image/jpeg", width: 160, height: 120 });
  for (const b of [png(5000, 10), png(0, 10), jpeg(160, 4000), Buffer.from("<svg xmlns='http://www.w3.org/2000/svg'/>"), Buffer.from("GIF89a..............................."), Buffer.from([0xff, 0xd8, 0xff]), Buffer.alloc(0)]) expect(pictureType(b)).toBeUndefined();
});

it("only from the one host", () => {
  expect(pictureUrl("https://avatars.githubusercontent.com/u/1?v=4", GITHUB_PICTURES)).toBe("https://avatars.githubusercontent.com/u/1?v=4&s=160");
  for (const u of ["http://avatars.githubusercontent.com/u/1", "https://avatars.githubusercontent.com.example.com/u/1", "https://a@avatars.githubusercontent.com/u/1", "https://127.0.0.1/u/1", "file:///etc/passwd", "", 5, null]) expect(pictureUrl(u, GITHUB_PICTURES)).toBeUndefined();
});

it("is kept for an account that is there, and goes with it", async () => {
  const dir = mkdtempSync(join(tmpdir(), "qixi-pictures-")), files = () => readdirSync(join(dir, PICTURES_DIR));
  answers["/good"] = (r) => r.end(PICTURE);
  answers["/large"] = (r) => r.end(Buffer.concat([PICTURE, Buffer.alloc(300_000)]));
  answers["/page"] = (r) => r.writeHead(200, { "content-type": "image/png" }).end("<html>");
  answers["/on"] = (r) => r.writeHead(302, { location: `${base}/good` }).end();
  for (const p of ["/large", "/page", "/on", "/none"]) expect(await keepPicture(dir, base + p, () => ID), p).toBe(false);
  expect(await keepPicture(dir, `${base}/good`, () => undefined)).toBe(false); // ended meanwhile
  expect(await keepPicture(dir, `${base}/good`, () => "../../x")).toBe(false);
  expect(await keepPicture(dir, `${base}/good`, () => ID)).toBe(true);
  expect([files(), statSync(join(dir, PICTURES_DIR, ID)).mode & 0o777, readPicture(dir, ID)?.type]).toEqual([[ID], 0o600, "image/png"]);
  expect(await keepPicture(dir, `${base}/page`, () => ID)).toBe(false); // what was there stays
  expect(files()).toEqual([ID]);
  writeAccounts(dir, { schemaVersion: 1, accounts: [] });
  expect(files()).toEqual([]);
});
