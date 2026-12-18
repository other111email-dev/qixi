// Qixi Setup (Q0049): the batch 39 review's fixes (fixS), on a fake home and fake payloads. Never the real home.
import { execFileSync } from "node:child_process";
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { describe, expect, it } from "vitest";
import { applyConnect, planConnect } from "./connect.ts";
import { realRunner, writeAtomic } from "./files.ts";
import { fakeHome, fakeHooks, fakePayload, SIMULATES_POSIX } from "./fixture.test-helpers.ts";
import { install, PAYLOAD_DIR_PREFIX, planUninstall, readPayload, uninstall, unpackPayloadFile } from "./install.ts";
import { installPaths, qixiConfigDir } from "./platform.ts";

const payload = (v: string) => {
  const p = readPayload(fakePayload(v));
  if ("error" in p) throw new Error(p.error);
  return p;
};

describe("payloads", () => {
  it("refuses a payload whose app is a link out of the payload", () => {
    const dir = fakePayload("0.1.0", { app: "linked" });
    const outside = mkdtempSync(join(tmpdir(), "zhinu-setup-outside-"));
    symlinkSync(outside, join(dir, "linked"));
    expect(readPayload(dir)).toMatchObject({ error: expect.stringContaining("not a link out of it") });
  });

  it.skipIf(SIMULATES_POSIX)("clears an unpacked payload file once installed, and on uninstall", async () => {
    const e = fakeHome();
    const dir = fakePayload("0.3.0");
    const tgz = join(e.home, "qixi-0.3.0.tar.gz");
    execFileSync("tar", ["-czf", tgz, "-C", dirname(dir), dir.split("/").pop()!]);
    const p = await unpackPayloadFile(e, tgz, { ...fakeHooks(), run: realRunner });
    if ("error" in p) throw new Error(p.error);
    const root = installPaths(e).root;
    expect(readdirSync(root).some((n) => n.startsWith(PAYLOAD_DIR_PREFIX))).toBe(true);
    expect((await install(e, p, {}, fakeHooks())).ok).toBe(true);
    expect(readdirSync(root).filter((n) => n.startsWith(PAYLOAD_DIR_PREFIX))).toEqual([]);
    // A later pick left unused, then uninstall: Setup's folder goes entirely.
    const again = await unpackPayloadFile(e, tgz, { ...fakeHooks(), now: () => new Date(1), run: realRunner });
    expect("error" in again).toBe(false);
    expect((await uninstall(e, {}, fakeHooks())).ok).toBe(true);
    expect(existsSync(root)).toBe(false);
  });
});

describe("uninstall moves only a knowledge base, and only the one shown", () => {
  it("never trashes the home folder, or a folder without _kb, as designs", async () => {
    for (const path of ["~", "~/Desktop"]) {
      const e = fakeHome();
      mkdirSync(join(e.home, "Desktop"), { recursive: true });
      mkdirSync(qixiConfigDir(e), { recursive: true });
      writeFileSync(join(qixiConfigDir(e), "kb.json"), JSON.stringify({ path }));
      await install(e, payload("0.1.0"), {}, fakeHooks());
      const plan = planUninstall(e, { removeDesigns: true });
      expect(plan.steps.join(" ")).not.toContain("trash");
      expect(plan.keeps.join(" ")).toContain("Setup won't move them");
      const h = fakeHooks();
      const r = await uninstall(e, { removeDesigns: true }, h);
      expect(r.ok).toBe(true);
      expect(h.trashed).toEqual([]);
      expect(r.lines.join(" ")).toContain("Setup won't move them");
      expect(existsSync(e.home)).toBe(true);
    }
  });

  it("never trashes the home folder as Qixi's settings", async () => {
    const e = fakeHome();
    e.env.ZHINU_CONFIG_DIR = e.home;
    await install(e, payload("0.1.0"), {}, fakeHooks());
    const h = fakeHooks();
    expect((await uninstall(e, { removeSettings: true }, h)).ok).toBe(true);
    expect(h.trashed).toEqual([]);
  });

  it.skipIf(SIMULATES_POSIX)("changes nothing when the knowledge base isn't the one shown", async () => {
    const e = fakeHome();
    const kb = join(e.home, "Documents", "Qixi");
    mkdirSync(join(kb, "_kb"), { recursive: true });
    await install(e, payload("0.1.0"), {}, fakeHooks());
    const plan = planUninstall(e, { removeDesigns: true });
    expect(plan.kbDir).toBe(kb);
    const h = fakeHooks();
    const r = await uninstall(e, { removeDesigns: true, shownKbDir: join(e.home, "Other") }, h);
    expect(r.ok).toBe(false);
    expect(h.trashed).toEqual([]);
    expect(existsSync(installPaths(e).appDir)).toBe(true);
    const ok = await uninstall(e, { removeDesigns: true, shownKbDir: plan.kbDir }, h);
    expect(ok.ok).toBe(true);
    expect(h.trashed).toEqual([kb]);
  });
});

describe("linked files", () => {
  it("writes another app's linked config where the link points, keeping the link", () => {
    const e = fakeHome();
    const real = join(e.home, "dotfiles", "claude.json");
    mkdirSync(dirname(real));
    writeFileSync(real, '{\n  "numStartups": 3\n}\n');
    const link = join(e.home, ".claude.json");
    symlinkSync(real, link);
    const plan = planConnect(e, "claude-code", { command: "/opt/Qixi-Setup.AppImage", args: ["--mcp"] });
    expect(plan.action).toBe("write");
    expect(applyConnect(e, plan).ok).toBe(true);
    expect(lstatSync(link).isSymbolicLink()).toBe(true);
    const c = JSON.parse(readFileSync(real, "utf8"));
    expect(c.numStartups).toBe(3);
    expect(c.mcpServers.qixi.args).toEqual(["--mcp"]);
  });

  it("never writes Setup's own files through a link", () => {
    const dir = mkdtempSync(join(tmpdir(), "zhinu-setup-link-"));
    const own = join(dir, "qixi.desktop");
    const target = join(dir, "someone-elses.txt");
    writeFileSync(target, "keep");
    symlinkSync(target, own);
    writeAtomic(own, "[Desktop Entry]\n");
    expect(lstatSync(own).isSymbolicLink()).toBe(false);
    expect(readFileSync(target, "utf8")).toBe("keep");
  });
});
