/** The checks of scripts/build-release.sh on a small repo of its own: what must never go out stops it, wherever it hides. */
import { execFileSync, spawnSync } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { describe, expect, it } from "vitest";

const script = join(import.meta.dirname, "../../scripts/build-release.sh");
// Not in the release copy itself.
const here = existsSync(script) && process.platform === "linux" && !spawnSync("strings", ["--version"]).error;

describe.skipIf(!here)("the release's checks", () => {
  // The first of release/check-patterns.txt; put together here so that this file doesn't match it.
  const home = ["", "home", "ben"].join("/");
  const release = (files: Record<string, string | Buffer>, link?: [string, string]) => {
    const repo = mkdtempSync(join(tmpdir(), "zhinu-release-"));
    const put = (f: string, data: string | Buffer) => (mkdirSync(dirname(join(repo, f)), { recursive: true }), writeFileSync(join(repo, f), data));
    mkdirSync(join(repo, "scripts"));
    copyFileSync(script, join(repo, "scripts/build-release.sh"));
    put("release/exclude.txt", "release/\nscripts/\n");
    put("release/check-patterns.txt", `# home\n${home}\\b\n`);
    put("release/check-allow.txt", "");
    put("release/check-allow-words.txt", "");
    put("release/ignored-allow.txt", "# meant to go out\nnotes/kept.local\n");
    put(".gitignore", "*.local\n");
    put("README.md", "hello\n");
    for (const [f, data] of Object.entries(files)) put(f, data);
    if (link) symlinkSync(link[1], join(repo, link[0]));
    const git = (...a: string[]) => execFileSync("git", ["-C", repo, "-c", "user.name=t", "-c", "user.email=t@example.com", ...a]);
    git("init", "-q");
    git("add", "-A", "-f");
    git("commit", "-q", "-m", "x");
    const r = spawnSync("bash", [join(repo, "scripts/build-release.sh"), "--check-only"], { encoding: "utf8", env: { ...process.env, TMPDIR: repo } });
    return { ok: r.status === 0, said: r.stdout + r.stderr };
  };
  const binary = (text: Buffer) => Buffer.concat([Buffer.from([0x7f, 0x45, 0x4c, 0x46, 0, 0, 1, 0xff]), text, Buffer.from([0, 0, 0xfe])]);

  it("passes a clean copy, also with an ignored file that is on the short list", () => {
    const r = release({ "notes/kept.local": "x\n", "a.bin": binary(Buffer.from("/home/jenkins/build")) });
    expect(r.ok, r.said).toBe(true);
  });

  it("stops on private content in text, in a binary file, in a name and in a link", () => {
    const found = (r: ReturnType<typeof release>, words: RegExp) => (expect(r.ok, r.said).toBe(false), expect(r.said).toMatch(words));
    found(release({ "a.txt": `see ${home}/x\n` }), /CHECK FAILED: a\.txt matches/);
    found(release({ "lib/a.bin": binary(Buffer.from(`${home}/src/a.c`)) }), /the binary file lib\/a\.bin has text/);
    found(release({ "a.dll": binary(Buffer.from(`${home}/src/a.c`, "utf16le")) }), /the binary file a\.dll has text/);
    found(release({ [`logs${home}/x.txt`]: "x\n" }), /the name logs\S* matches/);
    found(release({}, ["config", `${home}/.config`]), /the name config -> \S* matches/);
  });

  it("stops when a check can't be made", () => {
    const r = release({ "release/check-patterns.txt": "(\n" });
    expect([r.ok, r.said]).toEqual([false, expect.stringMatching(/CHECK FAILED: grep couldn't look/)]);
  });

  it("stops on a committed file that .gitignore names", () => {
    const r = release({ "secrets/keys.local": "x\n" });
    expect(r.ok, r.said).toBe(false);
    expect(r.said).toMatch(/secrets\/keys\.local is a file \.gitignore names/);
  });
}, 60_000);
