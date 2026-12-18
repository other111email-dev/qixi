import { posix, win32 } from "node:path";
import { describe, expect, it } from "vitest";
import { expandHome, isInside, leavesBase, relKey, toKey } from "./os-path.ts";

describe("isInside (batch 40 q6)", () => {
  it("POSIX: inside, the folder itself, siblings and escapes", () => {
    const o = { path: posix };
    expect(isInside("/kb/projects/a/x.kicad_sch", "/kb", o)).toBe(true);
    expect(isInside("/kb/projects/a/x.kicad_sch", "/kb/", o)).toBe(true);
    expect(isInside("/kb", "/kb", o)).toBe(false);
    expect(isInside("/kb", "/kb", { ...o, orSame: true })).toBe(true);
    expect(isInside("/kb2/x", "/kb", o)).toBe(false);
    expect(isInside("/kb/../etc/passwd", "/kb", o)).toBe(false);
    expect(isInside("/kb/..x/y", "/kb", o)).toBe(true); // a folder named "..x" is inside
    expect(isInside("/KB/x", "/kb", o)).toBe(false); // case matters on Linux
    expect(isInside("", "/kb", o)).toBe(false);
  });

  it("Windows: backslashes, either separator, case, drives, UNC", () => {
    const o = { path: win32 };
    const kb = "C:\\q\\home\\Documents\\Qixi";
    expect(isInside(`${kb}\\projects\\demo\\buses.kicad_sch`, kb, o)).toBe(true);
    expect(isInside(`${kb}/projects/demo/buses.kicad_sch`, kb, o)).toBe(true);
    expect(isInside(`c:\\Q\\HOME\\documents\\qixi\\x`, kb, o)).toBe(true);
    expect(isInside(kb, kb, o)).toBe(false);
    expect(isInside(`${kb}\\`, kb, { ...o, orSame: true })).toBe(true);
    expect(isInside(`${kb}2\\x`, kb, o)).toBe(false);
    expect(isInside(`${kb}\\..\\secret`, kb, o)).toBe(false);
    expect(isInside("D:\\q\\home\\Documents\\Qixi\\x", kb, o)).toBe(false);
    expect(isInside("\\\\server\\share\\x", kb, o)).toBe(false);
    expect(isInside("\\\\server\\share\\x\\y", "\\\\server\\share\\x", o)).toBe(true);
  });
});

describe("toKey / relKey / leavesBase", () => {
  it("leaves POSIX paths alone (a backslash is a file-name character there)", () => {
    expect(toKey("projects/a\\b", posix)).toBe("projects/a\\b");
    expect(relKey("/kb", "/kb/projects/a/x", posix)).toBe("projects/a/x");
  });
  it("gives / keys on Windows", () => {
    expect(toKey("projects\\demo\\buses", win32)).toBe("projects/demo/buses");
    expect(relKey("C:\\kb", "C:\\kb\\projects\\demo", win32)).toBe("projects/demo");
    expect(relKey("C:\\kb", "c:\\KB\\projects", win32)).toBe("projects");
  });
  it("leavesBase", () => {
    expect(leavesBase("..", posix)).toBe(true);
    expect(leavesBase("../x", posix)).toBe(true);
    expect(leavesBase("..x", posix)).toBe(false);
    expect(leavesBase("a/b", posix)).toBe(false);
    expect(leavesBase("..\\x", win32)).toBe(true);
    expect(leavesBase("D:\\x", win32)).toBe(true);
    expect(leavesBase("a\\b", win32)).toBe(false);
  });
});

describe("expandHome", () => {
  it("POSIX: as before", () => {
    expect(expandHome("~/Desktop/Qixi", "/home/a", posix)).toBe("/home/a/Desktop/Qixi");
    expect(expandHome("~", "/home/a", posix)).toBe("/home/a");
    expect(expandHome("~x/y", "/home/a", posix)).toBe("~x/y");
    expect(expandHome("/abs", "/home/a", posix)).toBe("/abs");
  });
  it("Windows: one separator", () => {
    expect(expandHome("~/Desktop/Zhinu Designs", "C:\\Users\\a", win32)).toBe("C:\\Users\\a\\Desktop\\Zhinu Designs");
    expect(expandHome("~\\Old place", "C:\\Users\\a", win32)).toBe("C:\\Users\\a\\Old place");
  });
});
