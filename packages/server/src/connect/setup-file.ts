/**
 * Qixi Connect as this Qixi hands it out (Q0330): one file that `apps/qixi/src/build-connect.ts` makes with the rest of the build. None in
 * a checkout that wasn't built; then no line is offered.
 */
import { createHash } from "node:crypto";
import { readFileSync, statSync } from "node:fs";
import { resolve } from "node:path";

const AT = resolve(import.meta.dirname, "../../../../apps/qixi/dist/node/qixi-connect-setup.sh");
/** The one for Windows (Q0480). */
export const FOR_WINDOWS = AT.replace(/sh$/, "ps1");
const all = new Map<string, { at: string; body: Buffer; sha256: string }>();

/** The bytes that are sent, and the hash of just these. */
export function setupFile(file = AT): { body: Buffer; sha256: string } | undefined {
  try {
    const s = statSync(file), at = `${file}|${s.ino}|${s.size}|${s.mtimeMs}`;
    let kept = all.get(file);
    if (kept?.at !== at) {
      const body = readFileSync(file);
      all.set(file, (kept = { at, body, sha256: createHash("sha256").update(body).digest("hex") }));
    }
    return kept;
  } catch {
    return undefined;
  }
}
