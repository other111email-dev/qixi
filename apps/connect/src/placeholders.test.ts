import { spawn } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { began, holdPlaces } from "./placeholders.ts";

function folders() {
  const at = realpathSync(mkdtempSync(join(tmpdir(), "zhinu-connect-"))), folder = join(at, "codex"), own = join(at, "own");
  mkdirSync(folder);
  mkdirSync(own);
  return { folder, own };
}
const FILES = { "config.toml": "", "hooks.json": "{}" }, DIRS = ["rules", "skills"], ALL = ["config.toml", "hooks.json", "rules", "skills"];
/** Another program of Qixi Connect that holds the same folder and doesn't let go. */
function another(folder: string, own: string) {
  const code = `import { holdPlaces } from ${JSON.stringify(new URL("./placeholders.ts", import.meta.url).href)};
    await holdPlaces(${JSON.stringify(folder)}, ${JSON.stringify(own)}, ${JSON.stringify(FILES)}, ${JSON.stringify(DIRS)}); console.log("held"); setInterval(() => {}, 1000);`;
  const p = spawn(process.execPath, ["--input-type=module", "-e", code], { stdio: ["ignore", "pipe", "inherit"], cwd: fileURLToPath(new URL(".", import.meta.url)) });
  return { p, held: new Promise<void>((r) => p.stdout.once("data", () => r())), end: new Promise((r) => p.once("close", r)) };
}

describe.skipIf(process.platform !== "linux")("what is made to be covered", { timeout: 30_000 }, () => {
  it("is there for as long as anybody is inside, and gone after", async () => {
    const { folder, own } = folders(), one = await holdPlaces(folder, own, FILES, DIRS), two = await holdPlaces(folder, own, FILES, DIRS);
    await one.release();
    await one.release(); // twice is once
    expect(readdirSync(folder).sort()).toEqual(ALL);
    await two.release();
    expect(readdirSync(folder)).toEqual([]);
    expect(readdirSync(own)).toEqual([]);
  });

  it("stays when it is the person's own now: written, put in its place, or filled", async () => {
    const { folder, own } = folders(), h = await holdPlaces(folder, own, FILES, DIRS);
    writeFileSync(join(folder, "config.toml"), "x");
    writeFileSync(join(folder, "new"), "{}");
    renameSync(join(folder, "new"), join(folder, "hooks.json"));
    writeFileSync(join(folder, "rules/mine"), "");
    await h.release();
    expect(readdirSync(folder).sort()).toEqual(["config.toml", "hooks.json", "rules"]);
  });

  it("what was moved aside when a run was cut off is taken away, or put back when it is the person's", async () => {
    const { folder, own } = folders(), h = await holdPlaces(folder, own, FILES, DIRS), at = (n: string) => join(folder, n);
    renameSync(at("config.toml"), at(".qixi-connect-config.toml"));
    writeFileSync(at(".qixi-connect-hooks.json"), "mine");
    rmSync(at("hooks.json"));
    await h.release();
    expect(readdirSync(folder)).toEqual(["hooks.json"]);
    expect(readFileSync(at("hooks.json"), "utf8")).toBe("mine");
  });

  it("stays while somebody is still inside, and goes with the next one", async () => {
    const { folder, own } = folders(), p = spawn("/bin/sleep", ["60"]), h = await holdPlaces(folder, own, FILES, DIRS);
    h.inside(p.pid!);
    await h.release();
    expect(readdirSync(folder).sort()).toEqual(ALL);
    await (await holdPlaces(folder, own, FILES, DIRS)).release();
    expect(readdirSync(folder).sort()).toEqual(ALL);
    p.kill("SIGKILL");
    await new Promise((r) => p.once("close", r));
    expect(began(p.pid!)).toBeUndefined();
    await (await holdPlaces(folder, own, FILES, DIRS)).release();
    expect(readdirSync(folder)).toEqual([]);
  });

  it("another program waits for its turn, and clears up after one that was cut off", async () => {
    const { folder, own } = folders(), a = another(folder, own);
    await a.held;
    let mine = false;
    const next = holdPlaces(folder, own, FILES, DIRS).then((h) => ((mine = true), h));
    await new Promise((r) => setTimeout(r, 500));
    expect(mine).toBe(false);
    a.p.kill("SIGKILL");
    await a.end;
    await (await next).release();
    expect(readdirSync(folder)).toEqual([]);
    expect(existsSync(join(own, "placeholders.json"))).toBe(false);
  });
});
