/**
 * An AI's sign-in where it can only be copied into its private folder: on Windows, where a link to a file needs an administrator (Qixi Q0480).
 * A copy that nobody watches would leave the person's own program a sign-in that is used up (Q0330): its maker takes each only once and gives a new one. So
 * while the copy is in use both are watched, and a renewed one goes over to the other side at once; and what a cut-off run left is brought back at the next start.
 *
 * What is written back comes from inside the wall, as on Linux, where the AI's program writes the real file itself. It must still be a sign-in of the same
 * account with nothing in it that wasn't there. Nothing of it is ever shown or logged.
 */
import { createHash, randomBytes } from "node:crypto";
import { existsSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { onTrial } from "./wall.ts";

/** Not decided yet whether a sign-in may be copied (Q0480): Q0330 said it never is. Until then only the trials do. */
const COPIES = false;
export const mayCopy = () => COPIES || onTrial();

const OFTEN = 200, NOTE = "sign-in.json";
type Json = Record<string, unknown>;
const object = (v: unknown): v is Json => !!v && typeof v === "object" && !Array.isArray(v);
const parsed = (b: Buffer | undefined): Json | undefined => {
  try {
    const v = JSON.parse(b!.toString("utf8")) as unknown;
    return object(v) ? v : undefined;
  } catch {
    return undefined;
  }
};
const read = (p: string): Buffer | undefined => {
  try {
    // The AI could have put anything there: a sign-in is a few thousand letters.
    return statSync(p).size > 200_000 ? undefined : readFileSync(p);
  } catch {
    return undefined;
  }
};
const hash = (b: Buffer) => createHash("sha256").update(b).digest("hex");

/** The same shape, only words and numbers changed; and the account, where it is named, the same. Names that may come and go are in `may`. */
export function follows(old: unknown, now: unknown, same: RegExp, may: RegExp, name = ""): boolean {
  if (object(old) && object(now)) return Object.keys(now).every((k) => (k in old ? follows(old[k], now[k], same, may, k) : may.test(k) && !object(now[k]))) && Object.keys(old).every((k) => k in now || may.test(k));
  if (Array.isArray(old) && Array.isArray(now)) return JSON.stringify(old) === JSON.stringify(now) || now.every((x) => typeof x === "string" && old.includes(x));
  if (same.test(name)) return old === now;
  return (old === null || !object(old)) && (now === null || ["string", "number", "boolean"].includes(typeof now)) && !Array.isArray(old);
}
/** What names whose it is, and what a renewal may add or leave out. FITTED for Codex 0.180.0 (login/src/auth/storage.rs, `AuthDotJson`, `TokenData`) and Claude Code. */
const SAME = /^(account_id|auth_mode|OPENAI_API_KEY|organizationUuid|subscriptionType)$/, MAY = /^(last_refresh|expiresAt|refreshTokenExpiresAt|rateLimitTier|scopes)$/;

/** A whole new file that takes the old one's name, readable by whom its folder says. */
function put(at: string, what: Buffer) {
  const beside = join(dirname(at), `.${basename(at)}-${randomBytes(6).toString("hex")}`);
  try {
    writeFileSync(beside, what, { mode: 0o600, flag: "wx" });
    renameSync(beside, at);
  } catch (e) {
    rmSync(beside, { force: true });
    throw e;
  }
}

/**
 * `real`: the person's own file. `copy`: where the AI finds it. `note`: a folder that the AI doesn't see, for what a cut-off run needs.
 * Returned: ends it, after a last look; false when a new sign-in couldn't be brought back, which the person has to hear.
 */
export function lend(real: string, copy: string, note: string): () => boolean {
  const first = read(real);
  if (!first || !parsed(first)) throw new Error("the AI's sign-in can't be read");
  let last = first, ok = true;
  const say = () => writeFileSync(join(note, NOTE), JSON.stringify({ real, copy, was: hash(last) }), { mode: 0o600 });
  put(copy, first);
  say();
  const look = () => {
    const out = read(real), inn = read(copy);
    try {
      if (inn && !inn.equals(last)) {
        const n = parsed(inn);
        if (!n) return; // Half written: the next look sees all of it.
        // Renewed by its person's own program meanwhile, too: that one is theirs, and stays.
        if (out?.equals(last) && follows(parsed(last), n, SAME, MAY)) put(real, inn), (last = inn), say(), (ok = true);
        else if (out && !out.equals(last) && parsed(out)) put(copy, out), (last = out), say();
        else ok = !!out && !out.equals(last);
      } else if (out && !out.equals(last) && parsed(out)) put(copy, out), (last = out), say();
    } catch {
      ok = false; // In use just now; tried again at the next look.
    }
  };
  const timer = setInterval(look, OFTEN);
  timer.unref();
  return () => {
    clearInterval(timer);
    for (let i = 0; i < 3; i++) {
      look();
      const c = read(copy);
      if (!c || c.equals(last)) break;
    }
    if (ok) rmSync(join(note, NOTE), { force: true });
    return ok;
  };
}

/** After a run that was cut off: a sign-in that was renewed in its last moment. Only while the person's own file is still the one that was copied. */
export function bringBack(note: string, real: string): void {
  const n = parsed(read(join(note, NOTE)));
  if (!n || typeof n["copy"] !== "string" || !existsSync(n["copy"])) return;
  const out = read(real), inn = read(n["copy"]);
  if (out && inn && hash(out) === n["was"] && !out.equals(inn) && follows(parsed(out), parsed(inn), SAME, MAY)) put(real, inn);
}
