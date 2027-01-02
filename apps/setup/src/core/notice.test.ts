/** The notice before installing (Qixi Q0590), on a fake home. */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, it } from "vitest";
import words from "@qixi/words/rules.json" with { type: "json" };
import { fakeHome } from "./fixture.test-helpers.ts";
import { notice, noticeSeen, noticeToShow } from "./notice.ts";
import { setupStateDir } from "./platform.ts";

it("is the rules' own part about risk, as it is for somebody alone on their computer", () => {
  const n = notice(), risk = words.parts.find((p) => p.id === "risk")!;
  expect(n.title).toBe(risk.title);
  expect(n.list).toHaveLength(risk.list!.length);
  expect(n.list.join(" ")).toContain("Check your design yourself before you build");
  // Nobody runs a server here, and nobody is shared with.
  expect(n.list.join(" ")).not.toMatch(/server|share/);
  expect(n.list).toContain("Whoever makes Qixi isn't liable for any damage from using it.");
  // The licence lets anybody run it without accepting anything: the step says so itself.
  expect(n.licence).toMatch(/a notice, not a contract.*don't have to accept.*sections 15 and 16/);
});

it("stands on GitHub in the same words: the readme, how to install, and the release notes", () => {
  const repo = join(import.meta.dirname, "../../../.."), overlay = join(repo, "release/overlay"), dir = existsSync(overlay) ? overlay : repo; // the public copy has them at its top
  for (const f of ["README.md", "INSTALL.md", "RELEASE-NOTES.md"]) {
    const text = readFileSync(join(dir, f), "utf8");
    for (const line of notice().list) expect(text.includes(`- ${line}\n`), `${f}: ${line}`).toBe(true);
  }
});

it("comes once, and again only when its words are other ones", () => {
  const e = fakeHome();
  expect(noticeToShow(e)).toEqual(notice());
  expect(noticeToShow(e)).toBeDefined(); // looking isn't having seen it
  noticeSeen(e, new Date("2027-01-01T10:00:00Z"));
  expect(noticeToShow(e)).toBeUndefined();
  const file = join(setupStateDir(e), "notice.json");
  expect(JSON.parse(readFileSync(file, "utf8"))).toEqual({ id: notice().id, at: "2027-01-01T10:00:00.000Z" });
  for (const other of ['{"id":"older words"}', "null", "{", ""]) {
    writeFileSync(file, other);
    expect(noticeToShow(e), other).toBeDefined();
  }
});

it("a folder that can't be written only brings it again", () => {
  const e = fakeHome();
  mkdirSync(join(setupStateDir(e), "notice.json"), { recursive: true });
  expect(() => noticeSeen(e)).toThrow();
  expect(noticeToShow(e)).toBeDefined();
});
