/**
 * Folder links in a Windows payload (Q0049, batch 39 n5): the build takes them out and lists them, Setup puts them
 * back. On Linux the "junction" type is ignored by Node, so the Windows branch makes absolute symbolic links here: the
 * test checks where they point.
 */
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, readlinkSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { fakeHome, fakeHooks, fakePayload, SIMULATES_POSIX } from "./fixture.test-helpers.ts";
import { install, readPayload } from "./install.ts";
import { installPaths } from "./platform.ts";
import { checkLinks, collectLinks, restoreLinks, unlinkLinksIn } from "./links.ts";

const made: string[] = [];
const tmp = () => {
  const d = mkdtempSync(join(tmpdir(), "zhinu-setup-links-"));
  made.push(d);
  return d;
};
afterEach(() => {
  for (const d of made.splice(0)) rmSync(d, { recursive: true, force: true });
});

/** A small pnpm-like tree: a workspace link, a store link, a link through a link, a file link. */
function pnpmTree(root: string) {
  mkdirSync(join(root, "packages", "core", "src"), { recursive: true });
  writeFileSync(join(root, "packages", "core", "src", "index.ts"), "export const x: number = 1;\n");
  mkdirSync(join(root, "node_modules", ".pnpm", "zod@4", "node_modules", "zod"), { recursive: true });
  writeFileSync(join(root, "node_modules", ".pnpm", "zod@4", "node_modules", "zod", "index.js"), "zod\n");
  mkdirSync(join(root, "apps", "zhinu", "node_modules", "@zhinu"), { recursive: true });
  symlinkSync("../../../../packages/core", join(root, "apps", "zhinu", "node_modules", "@zhinu", "core"));
  symlinkSync(".pnpm/zod@4/node_modules/zod", join(root, "node_modules", "zod"));
  // a link whose target is reached through another link (taken out first in sort order)
  symlinkSync("../node_modules/zod", join(root, "apps", "zod-again"));
  mkdirSync(join(root, "node_modules", ".bin"), { recursive: true });
  symlinkSync("../zod/index.js", join(root, "node_modules", ".bin", "zod"));
}

describe("collectLinks (the build, for Windows)", () => {
  it("lists folder links relative to their folder, copies file links, leaves no link behind", () => {
    const root = tmp();
    pnpmTree(root);
    const list = collectLinks(root, "resources/app/qixi");
    expect(list.links).toEqual([
      { path: "resources/app/qixi/apps/zhinu/node_modules/@zhinu/core", target: "../../../../packages/core" },
      { path: "resources/app/qixi/apps/zod-again", target: "../node_modules/.pnpm/zod@4/node_modules/zod" },
      { path: "resources/app/qixi/node_modules/zod", target: ".pnpm/zod@4/node_modules/zod" },
    ]);
    expect(existsSync(join(root, "node_modules", "zod"))).toBe(false);
    expect(lstatSync(join(root, "node_modules", ".bin", "zod")).isFile()).toBe(true);
    expect(readFileSync(join(root, "node_modules", ".bin", "zod"), "utf8")).toBe("zod\n");
    expect(checkLinks(list)).toEqual([]);
  });

  it("stops on a link out of the tree or to nothing", () => {
    const root = tmp();
    const outside = tmp();
    symlinkSync(outside, join(root, "out"));
    expect(() => collectLinks(root)).toThrow(/out of the tree/);
    const root2 = tmp();
    symlinkSync("nowhere", join(root2, "dangling"));
    expect(() => collectLinks(root2)).toThrow(/to nothing/);
  });
});

describe("checkLinks", () => {
  it("refuses paths and targets that leave the app folder", () => {
    expect(checkLinks({ linksSchemaVersion: 1, links: [{ path: "../x", target: "a" }] })[0]).toMatch(/outside the app/);
    expect(checkLinks({ linksSchemaVersion: 1, links: [{ path: "a/b", target: "../../.." }] })[0]).toMatch(/out of the app/);
    expect(checkLinks({ linksSchemaVersion: 1, links: [{ path: "a", target: "C:\\Windows" }] })[0]).toMatch(/absolute/);
    expect(checkLinks({ linksSchemaVersion: 1, links: [{ path: "/etc/x", target: "a" }] })[0]).toMatch(/outside the app/);
    expect(checkLinks({ linksSchemaVersion: 2, links: [] } as never)).toHaveLength(1);
  });
});

describe("checkLinks: crafted lists (fixS2)", () => {
  const one = (path: string, target: string) => checkLinks({ linksSchemaVersion: 1, links: [{ path, target }] });
  it("refuses backslashes, which Windows reads as separators", () => {
    expect(one("a\\..\\..\\..\\evil", "b")).toHaveLength(1);
    expect(one("a", "..\\..\\..\\Windows")).toHaveLength(1);
    expect(one("\\\\server\\share", "b")).toHaveLength(1);
    expect(one("a", "\\\\server\\share")).toHaveLength(1);
  });
  it("refuses drive letters, colons, control characters, empty and dot segments", () => {
    expect(one("C:evil", "b")).toHaveLength(1);
    expect(one("a", "c:x")).toHaveLength(1);
    expect(one("a:stream", "b")).toHaveLength(1);
    expect(one("a/\u0000b", "b")).toHaveLength(1);
    expect(one("a//b", "c")).toHaveLength(1);
    expect(one("./a", "c")).toHaveLength(1);
    expect(one("a/../b", "c")).toHaveLength(1);
    expect(one("", "c")).toHaveLength(1);
    expect(one("a", "")).toHaveLength(1);
  });
  it("refuses a target that climbs back after a name (it would go through a link)", () => {
    expect(one("y", "a/b/c/deep/../../..")).toHaveLength(1);
    expect(one("a/b/y", "../x/../z")).toHaveLength(1);
    expect(one("a/b/y", "../../x/y")).toEqual([]);
    expect(one("a/b/y", ".")).toEqual([]);
  });
  it("refuses a link inside another link, and one listed twice", () => {
    const list = { linksSchemaVersion: 1 as const, links: [{ path: "a/b/up", target: "../.." }, { path: "a/b/up/x", target: "../.." }] };
    expect(checkLinks(list).join(" ")).toMatch(/inside another link/);
    const twice = { linksSchemaVersion: 1 as const, links: [{ path: "a", target: "b" }, { path: "a", target: "c" }] };
    expect(checkLinks(twice).join(" ")).toMatch(/twice/);
  });
});

describe("restoreLinks", () => {
  it.skipIf(SIMULATES_POSIX)("elsewhere: relative links, as they were", () => {
    const root = tmp();
    pnpmTree(root);
    const list = collectLinks(root);
    expect(restoreLinks(root, "/final/app", list, false)).toBe(3);
    expect(readlinkSync(join(root, "node_modules", "zod"))).toBe(".pnpm/zod@4/node_modules/zod");
    expect(readFileSync(join(root, "apps", "zhinu", "node_modules", "@zhinu", "core", "src", "index.ts"), "utf8")).toContain("x: number");
  });

  it("never makes a link through a link already in the copy (fixS2)", () => {
    const outside = tmp();
    const root = tmp();
    mkdirSync(join(root, "a"));
    symlinkSync(outside, join(root, "a", "out"));
    expect(() => restoreLinks(root, "/final/app", { linksSchemaVersion: 1, links: [{ path: "a/out/evil", target: "../.." }] }, false)).toThrow(/through the link a\/out/);
    expect(() => restoreLinks(root, "/final/app", { linksSchemaVersion: 1, links: [{ path: "a/out/evil", target: "../.." }] }, true)).toThrow(/through the link/);
    expect(readdirSync(outside)).toEqual([]);
    // a file where a folder must go
    writeFileSync(join(root, "f"), "x");
    expect(() => restoreLinks(root, "/final/app", { linksSchemaVersion: 1, links: [{ path: "f/l", target: "../a" }] }, false)).toThrow(/isn't a folder/);
  });

  it.skipIf(SIMULATES_POSIX)("Windows: junctions to the app's final folder (absolute)", () => {
    const root = tmp();
    pnpmTree(root);
    const list = collectLinks(root);
    restoreLinks(root, "/final/app", list, true);
    expect(readlinkSync(join(root, "apps", "zhinu", "node_modules", "@zhinu", "core"))).toBe("/final/app/packages/core");
  });
});

describe("unlinkLinksIn (fixS2)", () => {
  it("takes the links out without following them, so removing the old app leaves the new one whole", () => {
    const root = tmp();
    const newApp = join(root, "app");
    mkdirSync(join(newApp, "packages", "core"), { recursive: true });
    writeFileSync(join(newApp, "packages", "core", "index.ts"), "keep\n");
    const old = join(root, "app.qixi-old");
    mkdirSync(join(old, "node_modules", "@zhinu"), { recursive: true });
    // as a Windows junction would: an absolute path into the app folder, which is the new app after the swap
    symlinkSync(join(newApp, "packages", "core"), join(old, "node_modules", "@zhinu", "core"));
    symlinkSync(join(newApp, "packages"), join(old, "pk"));
    expect(unlinkLinksIn(old)).toBe(2);
    rmSync(old, { recursive: true, force: true });
    expect(readFileSync(join(newApp, "packages", "core", "index.ts"), "utf8")).toBe("keep\n");
    expect(unlinkLinksIn(join(root, "missing"))).toBe(0);
  });
});

describe("install with a format-2 payload (links listed)", () => {
  it("puts the links back in the installed app, and refuses a bad list", async () => {
    const e = fakeHome("linux");
    made.push(e.home);
    const dir = fakePayload("0.2.0", { payloadSchemaVersion: 2, links: "app-links.json" });
    made.push(dir);
    mkdirSync(join(dir, "app", "resources", "real"), { recursive: true });
    writeFileSync(join(dir, "app", "resources", "real", "f.txt"), "here\n");
    writeFileSync(join(dir, "app-links.json"), JSON.stringify({ linksSchemaVersion: 1, links: [{ path: "resources/linked", target: "real" }] }));
    const payload = readPayload(dir);
    if ("error" in payload) throw new Error(payload.error);
    const r = await install(e, payload, {}, fakeHooks());
    expect(r.ok).toBe(true);
    const app = installPaths(e).appDir;
    expect(readlinkSync(join(app, "resources", "linked"))).toBe("real");
    expect(readFileSync(join(app, "resources", "linked", "f.txt"), "utf8")).toBe("here\n");

    writeFileSync(join(dir, "app-links.json"), JSON.stringify({ linksSchemaVersion: 1, links: [{ path: "resources/x", target: "../../../etc" }] }));
    expect(readPayload(dir)).toMatchObject({ error: expect.stringMatching(/link list is wrong/) });
    // fixS2: Windows separators and nested links are refused before anything is copied
    writeFileSync(join(dir, "app-links.json"), JSON.stringify({ linksSchemaVersion: 1, links: [{ path: "resources\\..\\..\\x", target: "real" }] }));
    expect(readPayload(dir)).toMatchObject({ error: expect.stringMatching(/link list is wrong/) });
    writeFileSync(join(dir, "app-links.json"), JSON.stringify({ linksSchemaVersion: 1, links: [{ path: "resources/up", target: ".." }, { path: "resources/up/x", target: "../.." }] }));
    expect(readPayload(dir)).toMatchObject({ error: expect.stringMatching(/link list is wrong/) });
  });

  it("a newer payload format is refused with a clear message", () => {
    const dir = fakePayload("0.3.0", { payloadSchemaVersion: 4 });
    made.push(dir);
    expect(readPayload(dir)).toMatchObject({ error: expect.stringMatching(/newer Setup/) });
  });
});
