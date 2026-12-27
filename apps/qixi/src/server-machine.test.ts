/** scripts/server-machine.sh (Q0104): what can be tried without a machine. The rest: .github/workflows/public-server.yml. */
import { spawnSync } from "node:child_process";
import { appendFileSync, copyFileSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";

const script = readFileSync(join(import.meta.dirname, "../../../scripts/server-machine.sh"), "utf8");

describe.skipIf(spawnSync("gpg", ["--version"]).status !== 0)("the key of a package source", () => {
  // Throwaway keys in a folder of their own; short, as gpg's sockets are in it.
  const home = mkdtempSync(join(tmpdir(), "qk-"));
  const gpg = (...args: string[]) => {
    const r = spawnSync("gpg", ["--homedir", home, "--batch", "--quiet", "--pinentry-mode", "loopback", "--passphrase", "", ...args]);
    if (r.status !== 0) throw new Error(String(r.stderr));
    return r.stdout;
  };
  afterAll(() => void spawnSync("gpgconf", ["--homedir", home, "--kill", "all"])); // this folder's own agent only
  const key = (who: string) => {
    gpg("--quick-gen-key", who, "ed25519", "sign", "never");
    const listed = String(gpg("--list-keys", "--with-colons", who));
    writeFileSync(join(home, `${who}.asc`), gpg("--armor", "--export", who));
    writeFileSync(join(home, `${who}.bin`), gpg("--export", who));
    return listed.split("\n").find((l) => l.startsWith("fpr"))!.split(":")[9]!;
  };
  const fn = /^keyring\(\) \{[\s\S]*?^\}/m.exec(script)![0];
  const takes = (file: string, fingerprint: string) => spawnSync("bash", ["-c", `set -euo pipefail; ${fn}\nkeyring "$1" "$2" "$3" || exit 9`, "sh", join(home, file), fingerprint, join(home, "out.gpg")], { env: { ...process.env, GNUPGHOME: home } }).status;

  it("is taken alone, and refused with another beside it, in either order and form", { timeout: 60_000 }, () => {
    const good = key("good"), bad = key("bad");
    expect(takes("good.asc", good)).toBe(0);
    expect(takes("good.bin", good)).toBe(0);
    expect(takes("bad.asc", good)).toBe(9);
    for (const form of ["asc", "bin"])
      for (const [a, b] of [["good", "bad"], ["bad", "good"]]) {
        copyFileSync(join(home, `${a}.${form}`), join(home, `both.${form}`));
        appendFileSync(join(home, `both.${form}`), readFileSync(join(home, `${b}.${form}`)));
        const status = takes(`both.${form}`, good);
        // Of two armoured blocks gpg may read only the first: then the keyring holds the right key alone.
        const inside = String(spawnSync("gpg", ["--homedir", home, "--batch", "--show-keys", "--with-colons", join(home, "out.gpg")]).stdout);
        expect(status === 9 || !inside.includes(bad), `${a}, ${b}, ${form}`).toBe(true);
        if (form === "bin") expect(status, `${a}, ${b}`).toBe(9);
      }
    writeFileSync(join(home, "two.asc"), gpg("--armor", "--export"));
    expect(takes("two.asc", good)).toBe(9);
    writeFileSync(join(home, "none"), "not a key");
    expect(takes("none", good)).toBe(9);
  });
});

it("no file with a name others can guess in a folder others can write", () => {
  expect(script).not.toMatch(/\/tmp\//);
});
