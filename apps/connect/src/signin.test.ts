/** A sign-in that is lent as a copy (Q0480): what a mistake here would cost is the person's own sign-in. Off for people until that is decided. */
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vitest";
import { noCopy } from "./elsewhere.ts";
import { bringBack, lend, mayCopy } from "./signin.ts";

const sign = (refresh: string, account = "a1", more = {}) => JSON.stringify({ auth_mode: "chatgpt", OPENAI_API_KEY: null, tokens: { id_token: "i", access_token: "x", refresh_token: refresh, account_id: account }, last_refresh: "2026-12-01T00:00:00Z", ...more });
function place() {
  const dir = mkdtempSync(join(tmpdir(), "zhinu-connect-")), note = join(dir, "note"), real = join(dir, "auth.json"), copy = join(note, "home", "auth.json");
  mkdirSync(join(note, "home"), { recursive: true });
  writeFileSync(real, sign("one"));
  return { dir, note, real, copy, is: (f: string) => (JSON.parse(readFileSync(f, "utf8")) as { tokens: { refresh_token: string } }).tokens.refresh_token };
}
const hash = (s: string) => createHash("sha256").update(s).digest("hex");
const soon = () => new Promise((r) => setTimeout(r, 700));

it("isn't done for people", () => {
  expect(mayCopy()).toBe(process.env["QIXI_CONNECT_TRIAL"] === "1");
  expect(noCopy("Codex")).toBe(process.platform === "win32" && !mayCopy() ? expect.stringContaining("isn't decided yet") : undefined);
});

it("a renewed one goes to the other side at once, whichever renewed it", async () => {
  const p = place(), end = lend(p.real, p.copy, p.note);
  expect(p.is(p.copy)).toBe("one");
  writeFileSync(p.copy, sign("two"));
  await soon();
  expect(p.is(p.real)).toBe("two");
  writeFileSync(p.real, sign("three"));
  await soon();
  expect(p.is(p.copy)).toBe("three");
  // In the last moment, too.
  writeFileSync(p.copy, sign("four"));
  expect([end(), p.is(p.real)]).toEqual([true, "four"]);
  expect(readdirSync(p.dir).sort()).toEqual(["auth.json", "note"]);
});

it("what isn't a renewal of the same sign-in never reaches the person's file", async () => {
  await Promise.all([sign("two", "another"), sign("two", "a1", { extra: "x" }), sign("two", "a1", { tokens: "x" }), sign("two", "a1", { OPENAI_API_KEY: "sk-x" }), "{}", "[]", "garbage", "", JSON.stringify({ x: "x".repeat(300_000) })].map(async (evil) => {
    const p = place(), end = lend(p.real, p.copy, p.note);
    writeFileSync(p.copy, evil);
    await soon();
    end();
    expect(readFileSync(p.real, "utf8")).toBe(sign("one"));
  }));
});

it("a folder that the AI made a link of is left alone", async () => {
  const p = place(), end = lend(p.real, p.copy, p.note), other = join(p.dir, "other");
  mkdirSync(other);
  writeFileSync(join(other, "auth.json"), sign("somebody's"));
  rmSync(join(p.note, "home"), { recursive: true });
  symlinkSync(other, join(p.note, "home"), "junction");
  writeFileSync(p.real, sign("newer"));
  await soon();
  expect([end(), p.is(p.real), p.is(join(other, "auth.json"))]).toEqual([true, "newer", "somebody's"]);
});

it("both renewed at once: the person's own stays", async () => {
  const p = place(), end = lend(p.real, p.copy, p.note);
  writeFileSync(p.copy, sign("inside"));
  writeFileSync(p.real, sign("outside"));
  await soon();
  expect([p.is(p.real), p.is(p.copy), end()]).toEqual(["outside", "outside", true]);
});

it("after a run that was cut off, a renewed one is brought back, unless the person's own changed", () => {
  const cut = () => {
    const p = place();
    // As if it had ended without a last look.
    lend(p.real, p.copy, p.note)();
    writeFileSync(join(p.note, "sign-in.json"), JSON.stringify({ real: p.real, copy: p.copy, was: hash(sign("one")) }));
    writeFileSync(p.copy, sign("late"));
    return p;
  };
  const a = cut();
  expect(bringBack(a.note)).toBe(true);
  expect(a.is(a.real)).toBe("late");
  const b = cut();
  writeFileSync(b.real, sign("newer"));
  expect(bringBack(b.note)).toBe(true);
  expect(b.is(b.real)).toBe("newer");
  expect(existsSync(b.copy)).toBe(true);
});
