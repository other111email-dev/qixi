/**
 * What runs in bubblewrap on a server (an editor's Python, a simulation with Verilog) sees the system and what it needs:
 * not Qixi's settings, the backups or its home folder, by whatever name they can be reached (Qixi Q0065).
 */
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { containedCommand, detectContainment } from "../python/native.ts";
import { verilogRunBox } from "../sim/verilog.ts";

const was = { HOME: process.env.HOME, ZHINU_CONFIG_DIR: process.env.ZHINU_CONFIG_DIR, QIXI_BACKUPS: process.env.QIXI_BACKUPS };
// Not under /tmp, which is empty in there anyway; removed at the end.
const outside = mkdtempSync(join(import.meta.dirname, "../../../../node_modules/.zhinu-fence-")), at = (...p: string[]) => join(outside, ...p);
afterAll(() => {
  rmSync(outside, { recursive: true });
  for (const [k, v] of Object.entries(was)) if (v === undefined) delete process.env[k]; else process.env[k] = v;
});

const boxes = (reads: string[], argv: string[]) => {
  const run = realpathSync(mkdtempSync(join(tmpdir(), "zhinu-run-"))), v = verilogRunBox(run, reads)(argv[0]!, argv.slice(1)), p = containedCommand(argv, reads, "bubblewrap");
  return [["Verilog", v.command, v.args], ["Python", p.cmd, p.args]] as const;
};

describe.skipIf(detectContainment() !== "bubblewrap")("a contained program", () => {
  // As on a server whose folders are on a second disk (docs/server.md): `disk` holds them, and they are bound to their places.
  const places = ["config", "backups", "home"];
  beforeAll(() => {
    for (const d of places) {
      mkdirSync(at("disk", d), { recursive: true });
      mkdirSync(at(d));
      writeFileSync(at("disk", d, "x"), `secret ${d}\n`);
    }
    mkdirSync(at("kb/inner"), { recursive: true });
    writeFileSync(at("kb/x"), "kb\n");
    writeFileSync(at("kb/inner/x"), "secret inner\n");
    symlinkSync(at("kb"), at("link"));
    Object.assign(process.env, { HOME: at("home"), ZHINU_CONFIG_DIR: at("config"), QIXI_BACKUPS: at("backups") });
  });
  const bound = places.flatMap((d) => ["--bind", at("disk", d), at(d)]);
  const inside = (cmd: string, args: readonly string[]) => spawnSync("bwrap", ["--dev-bind", "/", "/", ...bound, cmd, ...args], { encoding: "utf8" });

  it("sees what it was given and none of Qixi's own folders, nor the disk they really are on", () => {
    const files = [at("kb/x"), at("link/x"), ...places.flatMap((d) => [at(d, "x"), at("disk", d, "x")])];
    expect(inside("/bin/cat", files).stdout.match(/secret/g)).toHaveLength(6);
    for (const [name, cmd, args] of boxes([at("kb"), at("link"), "."], ["/bin/cat", ...files])) expect(inside(cmd, args).stdout, name).toBe("kb\nkb\n");
  });

  it("not the settings either when somebody keeps them in a folder it was given", () => {
    process.env.ZHINU_CONFIG_DIR = at("kb/inner");
    for (const [name, cmd, args] of boxes([at("kb")], ["/bin/cat", at("kb/x"), at("kb/inner/x")])) expect(inside(cmd, args).stdout, name).toBe("kb\n");
    process.env.ZHINU_CONFIG_DIR = at("config");
  });

  it("never the whole home folder, even when asked for", () => {
    for (const [name, cmd, args] of boxes([at("home"), outside, "/"], ["/bin/cat", at("home/x"), at("kb/x")])) expect(inside(cmd, args).stdout, name).toBe("");
  });
});
