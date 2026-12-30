/** .github/workflows/android.yml, the job that signs for Google Play (Q0410): its own lines, run here with a signing script that fails. */
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { REPO } from "./built-files.ts";

const FILE = join(REPO, ".github/workflows/android.yml");

describe.skipIf(process.platform !== "linux" || !existsSync(FILE))("signing for Google Play", () => {
  const text = readFileSync(FILE, "utf8"), play = text.slice(text.indexOf("\n  play:\n"));
  // As GitHub starts a step: `bash -e` when the file names no shell, and with pipefail when it says bash.
  const shell = /^defaults:\n {2}run:\n {4}shell: bash$/m.test(text) ? ["--noprofile", "--norc", "-eo", "pipefail"] : ["-e"];
  const lines = /- name: Sign it\n[^]*?\n {8}run: \|\n((?: {10}.*\n)+)/.exec(play)![1]!.replace(/^ {10}/gm, "");
  const sign = (script: string, key = "k") => {
    const top = mkdtempSync(join(tmpdir(), "qixi-play-")), at = (...p: string[]) => join(top, ...p);
    try {
      for (const d of ["apps/android", "temp/bundle"]) mkdirSync(at(d), { recursive: true });
      writeFileSync(at("temp/bundle/a.aab"), "a");
      writeFileSync(at("temp/bundle/SHA256SUMS.txt"), `${createHash("sha256").update("a").digest("hex")}  a.aab\n`);
      writeFileSync(at("apps/android/sign-bundle.sh"), `#!/bin/bash\n${script}\n`, { mode: 0o755 });
      writeFileSync(at("step.sh"), lines);
      const r = spawnSync("bash", [...shell, at("step.sh")], { cwd: top, encoding: "utf8", env: { PATH: process.env["PATH"], RUNNER_TEMP: at("temp"), JAVA_HOME_21_X64: "", GITHUB_RUN_NUMBER: "7", GITHUB_STEP_SUMMARY: at("summary"), GITHUB_OUTPUT: at("output"), QIXI_UPLOAD_KEY: key, QIXI_UPLOAD_PASSWORD: key } });
      return { ok: r.status === 0, signed: existsSync(at("output")) && readFileSync(at("output"), "utf8").includes("signed=1") };
    } finally {
      rmSync(top, { recursive: true, force: true });
    }
  };

  it("a signing that failed fails the job, and nothing is uploaded", () => {
    expect(sign('cp "$1" "$2"; echo Signed')).toEqual({ ok: true, signed: true });
    // Also when it left a file behind.
    for (const script of ['echo "The key can\'t be opened"; exit 1', 'cp "$1" "$2"; exit 1']) expect(sign(script), script).toEqual({ ok: false, signed: false });
    expect(sign("exit 1", "")).toEqual({ ok: true, signed: false }); // no key is set up
  });

  it("only for the owner, on the default branch, and not for a tag of that name", () => {
    const when = /^ {4}if: \$\{\{ (.*) \}\}$/m.exec(play)![1]!.split(" && ");
    expect(when).toEqual(expect.arrayContaining(["github.event_name == 'workflow_dispatch'", "github.actor == github.repository_owner", "github.triggering_actor == github.repository_owner", "github.ref_type == 'branch'", "github.ref_name == github.event.repository.default_branch"]));
    expect(play).toMatch(/^ {4}environment: google-play$/m);
  });
});
