/**
 * Qixi's own ngspice (Q0048): where it is looked for, the order against the
 * person's own, and the spinit Qixi writes for it. A fake copy (a shell script
 * answering --version and -b) stands in on every machine; a real staged copy
 * for this system (scripts/stage-ngspice.sh) also gets a real XSPICE run.
 */
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { bundledNgspiceHome, bundledProgram, findNgspice, findXspice, ngspicePlatform, runDeckIn, spinitText } from "./ngspice.ts";

const saved = { ...process.env };
afterEach(() => {
  for (const k of ["ZHINU_NGSPICE", "ZHINU_NGSPICE_HOME", "ZHINU_LIBNGSPICE"]) {
    if (saved[k] === undefined) delete process.env[k];
    else process.env[k] = saved[k];
  }
});

/** A fake bundled copy: bin/ngspice prints a version, and on -b writes where its spinit came from into the run folder. */
function fakeCopy(version = "47"): string {
  const home = mkdtempSync(join(tmpdir(), "zhinu-fake-ngspice-"));
  mkdirSync(join(home, "bin"), { recursive: true });
  mkdirSync(join(home, "lib", "ngspice"), { recursive: true });
  for (const cm of ["analog.cm", "digital.cm"]) writeFileSync(join(home, "lib", "ngspice", cm), "");
  const bin = bundledProgram(home, "linux");
  writeFileSync(bin, `#!/bin/sh\nif [ "$1" = "--version" ]; then echo "ngspice-${version} : Circuit level simulation program"; exit 0; fi\necho "$SPICE_SCRIPTS" > scripts.txt\ncat "$SPICE_SCRIPTS/spinit" > spinit.txt\n`);
  chmodSync(bin, 0o755);
  return home;
}

describe("Qixi's own ngspice (Q0048)", () => {
  it("names each system's copy by platform and arch", () => {
    expect(ngspicePlatform("linux", "x64")).toBe("linux-x64");
    expect(ngspicePlatform("win32", "x64")).toBe("win32-x64");
    expect(ngspicePlatform("darwin", "arm64")).toBe("darwin-arm64");
    expect(bundledProgram("/q", "win32").replace(/\\/g, "/")).toBe("/q/bin/ngspice_con.exe");
    expect(bundledProgram("/q", "linux").replace(/\\/g, "/")).toBe("/q/bin/ngspice");
  });

  it("writes a spinit loading the copy's own code models by full path, OSDI off", () => {
    const text = spinitText(["C:\\Qixi\\ngspice\\lib\\ngspice\\analog.cm", "/opt/q/lib/ngspice/digital.cm"]);
    expect(text).toContain(" codemodel C:/Qixi/ngspice/lib/ngspice/analog.cm");
    expect(text).toContain(" codemodel /opt/q/lib/ngspice/digital.cm");
    expect(text).toContain("unset osdi_enabled");
    expect(text).not.toContain("table.cm");
  });

  it("finds a copy in ZHINU_NGSPICE_HOME, and none when the folder has no program", () => {
    const home = fakeCopy();
    expect(bundledNgspiceHome({ ZHINU_NGSPICE_HOME: home }, "linux")).toBe(home);
    expect(bundledNgspiceHome({ ZHINU_NGSPICE_HOME: mkdtempSync(join(tmpdir(), "zhinu-empty-")) }, "linux")).toBeUndefined();
  });

  it.skipIf(process.platform === "win32")("uses its own copy before the PATH, and runs it with its spinit", async () => {
    const home = fakeCopy();
    process.env.ZHINU_NGSPICE_HOME = home;
    delete process.env.ZHINU_NGSPICE;
    const info = await findNgspice(true);
    expect(info).toMatchObject({ available: true, via: "program", bundled: true, version: "ngspice-47" });
    const dir = mkdtempSync(join(tmpdir(), "zhinu-run-"));
    await runDeckIn("t\nR1 a 0 1k\n.end\n", dir, { timeoutMs: 10_000 });
    const spinit = readFileSync(join(dir, "spinit.txt"), "utf8");
    expect(spinit).toContain(`codemodel ${join(home, "lib", "ngspice", "analog.cm")}`);
    expect(spinit).toContain(`codemodel ${join(home, "lib", "ngspice", "digital.cm")}`);
  });

  it.skipIf(process.platform === "win32")("a program the person names in ZHINU_NGSPICE wins over Qixi's copy", async () => {
    process.env.ZHINU_NGSPICE_HOME = fakeCopy("47");
    process.env.ZHINU_NGSPICE = bundledProgram(fakeCopy("44"), "linux");
    const info = await findNgspice(true);
    expect(info.version).toBe("ngspice-44");
    expect(info.bundled).toBeUndefined();
  });
});

// A real copy staged for this system (vendor/ngspice/<platform>-<arch>): it must run XSPICE with Qixi's spinit.
const staged = bundledNgspiceHome({});
describe.skipIf(!staged)("the staged copy for this system", () => {
  it("runs an XSPICE deck with its own code models", async () => {
    delete process.env.ZHINU_NGSPICE;
    delete process.env.ZHINU_NGSPICE_HOME;
    const info = await findNgspice(true);
    expect(info.bundled).toBe(true);
    expect(await findXspice(true)).toEqual({ available: true });
  }, 60_000);
});
