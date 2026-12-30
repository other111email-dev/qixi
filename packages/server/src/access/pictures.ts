/**
 * The picture of an account at a service (Qixi Q0300): `<config>/account-pictures/<account id>`, one small file each (0600).
 *
 * The pages take pictures from this server only, so Qixi fetches it, after somebody signed in or added the account, and nobody waits for
 * it. Only GitHub's: its answer to "who is this" has the address without any permission, Google would have to be asked for more. Only from
 * the one host GitHub has them at, only a PNG or JPEG that is one by its own bytes, and small. The file goes with the account (accounts.ts).
 */
import { createHash } from "node:crypto";
import { chmodSync, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

export const PICTURES_DIR = "account-pictures";
export const PICTURE_PATH = "/api/picture/";
export const GITHUB_PICTURES = "https://avatars.githubusercontent.com";
const BYTES_MAX = 200_000, SIDE_MAX = 1024, FETCH_MS = 10_000, SIDE = 160;

const at = (dir: string, account: string) => join(dir, PICTURES_DIR, account);
const ID = /^[0-9a-f-]{36}$/;

/** What it is by its own bytes, with its sides; undefined: not one that is shown. */
export function pictureType(b: Buffer): { type: "image/png" | "image/jpeg"; width: number; height: number } | undefined {
  const fits = (width: number, height: number) => width > 0 && height > 0 && width <= SIDE_MAX && height <= SIDE_MAX;
  if (b.length > 24 && b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) && b.toString("latin1", 12, 16) === "IHDR") {
    const width = b.readUInt32BE(16), height = b.readUInt32BE(20);
    return fits(width, height) ? { type: "image/png", width, height } : undefined;
  }
  if (b.length < 4 || b[0] !== 0xff || b[1] !== 0xd8) return undefined;
  // From one marker to the next, until the one that says the size (ITU T.81, B.2.2).
  for (let i = 2; i + 9 <= b.length && b[i] === 0xff; ) {
    const m = b[i + 1]!;
    if (m === 0xff) { i++; continue; }
    if (m >= 0xc0 && m <= 0xcf && m !== 0xc4 && m !== 0xc8 && m !== 0xcc) {
      const height = b.readUInt16BE(i + 5), width = b.readUInt16BE(i + 7);
      return fits(width, height) ? { type: "image/jpeg", width, height } : undefined;
    }
    i += 2 + b.readUInt16BE(i + 2);
  }
  return undefined;
}

/** The address to fetch, of what a service said; undefined: not one that is fetched. */
export function pictureUrl(said: unknown, host: string): string | undefined {
  if (typeof said !== "string" || said.length > 500 || !URL.canParse(said)) return undefined;
  const u = new URL(said);
  if (u.origin !== new URL(host).origin || u.username || u.password) return undefined;
  u.searchParams.set("s", String(SIDE));
  return u.href;
}

/** Fetches it and keeps it for the account, when that is still there (`account`). False: there is none, and what was there stays. */
export async function keepPicture(dir: string, url: string, account: () => string | undefined): Promise<boolean> {
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    const r = await fetch(url, { headers: { "user-agent": "Qixi", accept: "image/png, image/jpeg" }, redirect: "error", signal: AbortSignal.timeout(FETCH_MS) });
    if (!r.ok) return false;
    for await (const c of r.body ?? []) {
      if ((size += c.length) > BYTES_MAX) return false;
      chunks.push(c);
    }
  } catch {
    return false; // without a network there is a letter
  }
  const b = Buffer.concat(chunks), id = pictureType(b) && account();
  if (!id || !ID.test(id)) return false;
  mkdirSync(join(dir, PICTURES_DIR), { recursive: true, mode: 0o700 });
  chmodSync(join(dir, PICTURES_DIR), 0o700);
  const file = at(dir, id), tmp = `${file}.${process.pid}.tmp`;
  rmSync(tmp, { force: true });
  writeFileSync(tmp, b, { mode: 0o600, flag: "wx" });
  renameSync(tmp, file);
  return true;
}

export function readPicture(dir: string, account: string): { data: Buffer; type: string; tag: string } | undefined {
  if (!ID.test(account)) return undefined;
  try {
    const data = readFileSync(at(dir, account)), t = pictureType(data);
    return t && { data, type: t.type, tag: createHash("sha256").update(data).digest("hex").slice(0, 12) };
  } catch {
    return undefined;
  }
}

/** Those of accounts that are gone, and halves. */
export function tidyPictures(dir: string, accounts: ReadonlySet<string>): void {
  const all = join(dir, PICTURES_DIR);
  try {
    if (existsSync(all)) for (const f of readdirSync(all)) if (!accounts.has(f)) rmSync(join(all, f), { force: true });
  } catch (e) {
    console.error(`Qixi sign-in: pictures of accounts that are gone couldn't be removed: ${(e as Error).message}`);
  }
}
