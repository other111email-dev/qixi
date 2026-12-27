/** `zhinu people remove-person`: the last owner takes a second word. */
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { AccessStore } from "@zhinu/server/access";
import { expect, it, vi } from "vitest";
import { runPeople } from "./people.ts";

it("removes somebody, but the only owner only when told so twice", async () => {
  const dir = (process.env.ZHINU_CONFIG_DIR = mkdtempSync(join(tmpdir(), "zhinu-cli-people-")));
  const recent = { zhinu: [{ id: "my/blink", at: "2026-12-26T00:00:00.000Z" }] }, roots = { schemaVersion: 4, roots: [{ kind: "kb" }] };
  writeFileSync(join(dir, "prefs.json"), JSON.stringify({ "Mei Lin": { recent, talkSend: "auto" }, Ben: { recent } }));
  writeFileSync(join(dir, "explorer.json"), JSON.stringify({ "/kb": { "Mei Lin": roots, Ben: roots } }));
  vi.spyOn(console, "log").mockImplementation(() => undefined);
  const store = new AccessStore(), names = () => store.list().people.map((p) => p.name);
  for (const [person, level] of [["Ben", "owner"], ["Olaf", "owner"], ["Mei Lin", "editor"]] as const) store.invite({ person, level, by: "test" });
  const run = (args: string[], yes?: boolean) => runPeople(["remove-person", ...args], yes ? { yes } : {}, () => "me");
  expect(await run(["mei", "lin"])).toBe(0);
  // As when an owner removes them on the page: their last cells and folders go, nobody else's.
  expect(JSON.parse(readFileSync(join(dir, "prefs.json"), "utf8"))).toEqual({ "Mei Lin": { talkSend: "auto", schemaVersion: 2 }, Ben: { recent, schemaVersion: 2 } });
  expect(JSON.parse(readFileSync(join(dir, "explorer.json"), "utf8"))).toEqual({ "/kb": { Ben: roots } });
  expect(await run(["Olaf"])).toBe(0);
  await expect(run(["ben"])).rejects.toThrow(/only owner here.*Nothing was changed.*--yes/);
  expect(names()).toEqual(["Ben"]);
  expect(await runPeople(["take-over", "ben"], {}, () => "me")).toBe(0);
  expect(store.named("Ben").all).toBe(true);
  await expect(runPeople(["take-over", "Mei"], {}, () => "me")).rejects.toThrow(/Nobody called Mei/);
  expect(await run(["ben"], true)).toBe(0);
  expect(names()).toEqual([]);
  await expect(run(["Ben"])).rejects.toThrow(/Nobody called Ben/);
});
