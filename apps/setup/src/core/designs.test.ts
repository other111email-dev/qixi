// Setup asks where designs go (Zhinü D0525, batch 43 a2), on fake homes. Never the real home.
import { chmodSync, existsSync, mkdirSync, readdirSync, readFileSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { designsChoice, findKb, pickedDesigns } from "./designs.ts";
import { fakeHome, fakeHooks, fakePayload, SIMULATES_POSIX } from "./fixture.test-helpers.ts";
import { install, planInstall, readPayload } from "./install.ts";
import { installPaths, qixiConfigDir, type SetupEnv, setupStateDir } from "./platform.ts";

const payload = (v: string, o?: Parameters<typeof fakePayload>[1]) => {
  const p = readPayload(fakePayload(v, o));
  if ("error" in p) throw new Error(p.error);
  return p;
};
const setting = (e: SetupEnv) => join(qixiConfigDir(e), "kb.json");
const kbAt = (dir: string, v = 21) => {
  mkdirSync(join(dir, "_kb"), { recursive: true });
  writeFileSync(join(dir, "_kb", "kb.json"), JSON.stringify({ kbSchemaVersion: v }));
};
const home = () => {
  const e = fakeHome();
  mkdirSync(join(e.home, "Documents"));
  return e;
};

// The server's own rule, to compare with (`as string`: not part of Setup's type check; loading it takes seconds).
let kbChoice: (configDir: string, home: string) => { chosen?: string; suggested: string };
beforeAll(async () => {
  ({ kbChoice } = await import("../../../../packages/server/src/workspace.ts" as string));
}, 60_000);

// kbChoice reads these from the process: out of the way here.
const saved: Record<string, string | undefined> = {};
beforeEach(() => {
  for (const k of ["ZHINU_KB", "ZHINU_WORKSPACE"]) {
    saved[k] = process.env[k];
    delete process.env[k];
  }
});
afterEach(() => {
  for (const [k, v] of Object.entries(saved)) if (v !== undefined) process.env[k] = v;
});

describe.skipIf(SIMULATES_POSIX)("where the designs go", () => {
  it("a new person: Documents/Qixi is offered, and installing keeps it where Qixi reads it, so Qixi asks nothing", async () => {
    const e = home();
    const docs = join(e.home, "Documents", "Qixi");
    const plan = planInstall(e, payload("0.1.0"));
    expect(plan.designs).toEqual({ dir: docs, kept: false, options: [{ dir: docs, kind: "new" }] });
    expect(plan.steps.join("\n")).toContain(`Keep your designs in ${docs}`);
    expect(existsSync(setting(e))).toBe(false); // looking changes nothing
    const r = await install(e, payload("0.1.0"), { designsDir: plan.designs.dir }, fakeHooks());
    expect(r.lines.join("\n")).toContain(`Your designs go in ${docs}`);
    expect(JSON.parse(readFileSync(setting(e), "utf8")).path).toBe(docs);
    expect(kbChoice(qixiConfigDir(e), e.home).chosen).toBe(docs);
  });

  it("an upgrade, a reinstall and a downgrade keep the present folder, whatever is passed", async () => {
    const e = home();
    const mine = join(e.home, "Work", "My designs");
    kbAt(mine);
    mkdirSync(qixiConfigDir(e), { recursive: true });
    const text = `{"path": "~/Work/My designs", "mine": 1}\n`;
    writeFileSync(setting(e), text);
    for (const [v, kind] of [["0.1.0", "install"], ["0.2.0", "upgrade"], ["0.2.0", "reinstall"], ["0.1.0", "downgrade"]] as const) {
      const other = join(e.home, "Documents", "Qixi");
      const plan = planInstall(e, payload(v), { designsDir: other });
      expect(plan).toMatchObject({ kind, designs: { dir: mine, kept: true } });
      const r = await install(e, payload(v), { designsDir: other }, fakeHooks());
      expect(r.lines.join("\n")).toContain(`Your designs (${mine})`);
      expect(readFileSync(setting(e), "utf8")).toBe(text);
      expect(existsSync(other)).toBe(false);
    }
  });

  it("a folder chosen in Qixi between the look and the click wins", async () => {
    const e = home();
    const shown = planInstall(e, payload("0.1.0")).designs.dir;
    mkdirSync(qixiConfigDir(e), { recursive: true });
    writeFileSync(setting(e), JSON.stringify({ path: join(e.home, "Elsewhere") }));
    await install(e, payload("0.1.0"), { designsDir: shown }, fakeHooks());
    expect(JSON.parse(readFileSync(setting(e), "utf8")).path).toBe(join(e.home, "Elsewhere"));
  });

  it("finds folders as Qixi does (the server's kbChoice), on each kind of home", async () => {
    const homes: ((e: SetupEnv) => void)[] = [
      () => {},
      (e) => mkdirSync(join(e.home, "Documents")),
      (e) => mkdirSync(join(e.home, "Desktop", "Qixi"), { recursive: true }), // no _kb: not designs
      (e) => kbAt(join(e.home, "Desktop", "Qixi")),
      (e) => mkdirSync(join(e.home, "Desktop", "Zhinu Designs"), { recursive: true }),
      (e) => { kbAt(join(e.home, "Desktop", "Qixi")); mkdirSync(join(e.home, "Desktop", "Zhinu Designs")); },
      (e) => kbAt(join(e.home, "Qixi")), // no Desktop folder
      (e) => { mkdirSync(qixiConfigDir(e), { recursive: true }); writeFileSync(join(qixiConfigDir(e), "workspace.json"), `{"path":"~/Old place"}`); },
      (e) => { mkdirSync(qixiConfigDir(e), { recursive: true }); writeFileSync(setting(e), "{ not json"); },
      (e) => { kbAt(join(e.home, "Desktop", "Qixi")); mkdirSync(qixiConfigDir(e), { recursive: true }); writeFileSync(join(qixiConfigDir(e), "workspace.json"), `{"path":"~/Desktop/Zhinu Designs"}`); },
    ];
    for (const [i, make] of homes.entries()) {
      const e = fakeHome();
      make(e);
      const ours = designsChoice(e), theirs = kbChoice(qixiConfigDir(e), e.home);
      expect(ours.chosen, `home ${i}`).toBe(theirs.chosen);
      if (!theirs.chosen) expect(ours.options[0]!.dir, `home ${i}`).toBe(theirs.suggested);
    }
  });

  it("designs already in Documents/Qixi are offered as they are; the format warning reads the offered folder", () => {
    const e = home();
    const docs = join(e.home, "Documents", "Qixi");
    kbAt(docs, 22);
    expect(findKb(e)).toMatchObject({ dir: docs, kbSchemaVersion: 22 });
    const plan = planInstall(e, payload("0.1.0"));
    expect(plan.designs.options).toEqual([{ dir: docs, kind: "existing" }]);
    expect(plan.needsAcknowledge).toBe(true);
  });

  it("a picked folder: empty or with designs is used as it is, any other gets a Qixi folder inside; Qixi's own are refused", () => {
    const e = home();
    const empty = join(e.home, "Empty"), full = join(e.home, "Full"), mine = join(e.home, "Mine");
    mkdirSync(empty);
    mkdirSync(full);
    writeFileSync(join(full, "letter.txt"), "x");
    kbAt(mine);
    expect(pickedDesigns(e, empty)).toEqual({ dir: empty });
    expect(pickedDesigns(e, mine)).toEqual({ dir: mine });
    expect(pickedDesigns(e, full)).toEqual({ dir: join(full, "Qixi") });
    expect(pickedDesigns(e, e.home)).toEqual({ dir: join(e.home, "Qixi") });
    mkdirSync(join(full, "Qixi"));
    writeFileSync(join(full, "Qixi", "package.json"), "{}");
    expect(pickedDesigns(e, full)).toMatchObject({ error: expect.stringContaining("already there") });
    expect(pickedDesigns(e, join(e.home, "nowhere"))).toHaveProperty("error");
    mkdirSync(join(installPaths(e).appDir, "x"), { recursive: true });
    mkdirSync(qixiConfigDir(e), { recursive: true });
    symlinkSync(installPaths(e).appDir, join(e.home, "link"));
    for (const own of [installPaths(e).root, join(installPaths(e).appDir, "x"), qixiConfigDir(e), join(e.home, "link")]) expect(pickedDesigns(e, own), own).toHaveProperty("error");
  });

  it("a picked folder with spaces, accents and quotes is kept as it is, and Qixi reads the same", async () => {
    const e = home();
    const odd = join(e.home, "Éléctronique d'été, 织女 \"v2\"");
    mkdirSync(odd);
    expect(pickedDesigns(e, odd)).toEqual({ dir: odd });
    await install(e, payload("0.1.0"), { designsDir: odd }, fakeHooks());
    expect(kbChoice(qixiConfigDir(e), e.home).chosen).toBe(odd);
    expect(readdirSync(odd)).toEqual([]); // the write test leaves nothing
    // A link to a folder is used by the name the person picked; one to nowhere isn't a folder.
    symlinkSync(odd, join(e.home, "to odd"));
    symlinkSync(join(e.home, "nowhere"), join(e.home, "to nowhere"));
    expect(pickedDesigns(e, join(e.home, "to odd"))).toEqual({ dir: join(e.home, "to odd") });
    expect(pickedDesigns(e, join(e.home, "to nowhere"))).toHaveProperty("error");
  });

  it("the Qixi folder made inside a picked one is never Setup's own, whatever its capitals (Windows: Programs picked)", () => {
    const w = fakeHome("win32"), programs = join(w.env.LOCALAPPDATA!, "Programs");
    mkdirSync(programs, { recursive: true });
    writeFileSync(join(programs, "other.txt"), "x");
    for (const there of [false, true]) {
      if (there) mkdirSync(installPaths(w).appDir, { recursive: true });
      expect(pickedDesigns(w, programs), String(there)).toMatchObject({ error: expect.stringMatching(/belongs to Qixi's own|already there/) });
    }
    // Linux tells capitals apart: ~/.local/opt/Qixi isn't Setup's ~/.local/opt/qixi. macOS doesn't.
    const settings = (e: SetupEnv) => { mkdirSync(join(e.home, ".config", "ZHINU"), { recursive: true }); return pickedDesigns(e, join(e.home, ".config", "ZHINU")); };
    expect(settings(fakeHome())).toHaveProperty("dir");
    expect(settings(fakeHome("darwin"))).toHaveProperty("error");
  });

  it("a folder inside other designs is refused, and names them", () => {
    const e = home(), mine = join(e.home, "Mine");
    kbAt(mine);
    mkdirSync(join(mine, "projects", "amp"), { recursive: true });
    expect(pickedDesigns(e, join(mine, "projects", "amp"))).toEqual({ error: expect.stringContaining(`inside your Qixi designs in ${mine}`) });
  });

  it.skipIf(process.getuid?.() === 0)("a folder that can't be written is refused when picked, and never kept by the install", async () => {
    const e = home();
    const shut = join(e.home, "Shut");
    mkdirSync(shut);
    chmodSync(shut, 0o555);
    expect(pickedDesigns(e, shut)).toEqual({ error: expect.stringContaining(`can't write in ${shut}`) });
    const r = await install(e, payload("0.1.0"), { designsDir: shut }, fakeHooks());
    expect(r.ok).toBe(true);
    expect(r.lines.join("\n")).toContain("Qixi will ask where to keep them");
    expect(existsSync(setting(e))).toBe(false);
    chmodSync(shut, 0o755);
  });

  it("an upgrade says when the chosen folder isn't there now, and still keeps the choice", () => {
    const e = home(), gone = join(e.home, "USB", "Designs");
    mkdirSync(qixiConfigDir(e), { recursive: true });
    writeFileSync(setting(e), JSON.stringify({ path: gone }));
    const plan = planInstall(e, payload("0.1.0"));
    expect(plan.designs).toMatchObject({ dir: gone, kept: true });
    expect(plan.warnings.join("\n")).toContain(`${gone}, the folder for your designs, isn't there now`);
    kbAt(gone);
    expect(planInstall(e, payload("0.1.0")).warnings).toEqual([]);
  });

  it("a folder that can't be made: Qixi is installed, nothing is kept, and the person is told Qixi will ask", async () => {
    const e = home();
    writeFileSync(join(e.home, "file"), "");
    const r = await install(e, payload("0.1.0"), { designsDir: join(e.home, "file", "Qixi") }, fakeHooks());
    expect(r.ok).toBe(true);
    expect(r.lines.join("\n")).toContain("Qixi will ask where to keep them");
    expect(existsSync(setting(e))).toBe(false);
  });

  it("an unreadable setting is copied to Setup's backups before a new one is written", async () => {
    const e = home();
    mkdirSync(qixiConfigDir(e), { recursive: true });
    writeFileSync(setting(e), "{ not json");
    await install(e, payload("0.1.0"), {}, fakeHooks());
    expect(readFileSync(join(setupStateDir(e), "backups", "qixi", "2026-12-17T03-00-00-000Z-kb.json"), "utf8")).toBe("{ not json");
    expect(JSON.parse(readFileSync(setting(e), "utf8")).path).toBe(join(e.home, "Documents", "Qixi"));
  });
});
