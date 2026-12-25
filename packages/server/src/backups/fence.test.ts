/**
 * What runs in bubblewrap on a server (an editor's Python and simulations) sees neither Qixi's settings nor the backups,
 * which are outside the home folder there (Qixi Q0065).
 */
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, expect, it } from "vitest";
import { containedCommand, detectContainment } from "../python/native.ts";
import { verilogRunBox } from "../sim/verilog.ts";

const was = { HOME: process.env.HOME, ZHINU_CONFIG_DIR: process.env.ZHINU_CONFIG_DIR, QIXI_BACKUPS: process.env.QIXI_BACKUPS };
// Not under /tmp, which is hidden anyway; removed at the end.
const outside = mkdtempSync(join(import.meta.dirname, "../../../../node_modules/.zhinu-fence-")), home = mkdtempSync(join(tmpdir(), "zhinu-home-"));
afterAll(() => {
  rmSync(outside, { recursive: true });
  for (const [k, v] of Object.entries(was)) if (v === undefined) delete process.env[k]; else process.env[k] = v;
});

it.skipIf(detectContainment() !== "bubblewrap")("a contained program sees neither the settings nor the backups, and still sees the rest", () => {
  for (const d of ["config", "backups", "other"]) {
    mkdirSync(join(outside, d));
    writeFileSync(join(outside, d, "x"), d);
  }
  Object.assign(process.env, { HOME: home, ZHINU_CONFIG_DIR: join(outside, "config"), QIXI_BACKUPS: join(outside, "backups") });
  const look = ["/bin/sh", ["-c", `cd "${outside}" && cat config/x backups/x other/x`]] as const, run = realpathSync(mkdtempSync(join(tmpdir(), "zhinu-run-")));
  const box = verilogRunBox(run)(look[0], [...look[1]]), py = containedCommand([look[0], ...look[1]], [], "bubblewrap");
  for (const [cmd, args] of [[box.command, box.args], [py.cmd, py.args]] as const) expect(spawnSync(cmd, args, { encoding: "utf8" }).stdout).toBe("other");
});
