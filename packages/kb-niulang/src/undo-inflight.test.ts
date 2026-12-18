/**
 * Ctrl+Z right after an edit (batch 25 group D, the e2e full pass): a feature edit writes its file, then rebuilds the
 * body, and joins the undo log only when it ends. Undo in between must wait for it and undo the edit, not refuse
 * the change before it as "changed outside Niulang".
 */
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { UndoJournal } from "./undo.ts";

const dir = mkdtempSync(join(tmpdir(), "niulang-undo-inflight-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

describe("undo waits for your own change still on its way", () => {
  it("an edit still rebuilding is the one undone", async () => {
    const j = new UndoJournal(dir);
    const file = join(dir, "features.json");
    const write = (v: string) => async () => {
      j.touch("features.json");
      writeFileSync(file, v);
    };
    await j.track("Ben", () => "added Hole 1", write("clearance"));
    let rebuilt!: () => void;
    const rebuilding = new Promise<void>((r) => (rebuilt = r));
    const edit = j.track("Ben", () => "changed Hole 1", async () => {
      await write("counterbore")();
      await rebuilding; // the body's rebuild
    });
    // Without waiting, the add is on top and its file was changed with no entry yet: refused.
    expect(() => j.undo("Ben")).toThrow(/changed outside Niulang/);
    const undone = j.settled("Ben").then(() => j.undo("Ben"));
    rebuilt();
    await edit;
    expect((await undone)?.text).toMatch(/changed Hole 1/);
    expect(readFileSync(file, "utf8")).toBe("clearance");
  });

  it("someone else's command in flight doesn't hold your undo", async () => {
    const j = new UndoJournal(dir);
    let done!: () => void;
    const agent = j.track("claude", () => "x", () => new Promise<void>((r) => (done = r)));
    await j.settled("Ben");
    done();
    await agent;
  });
});
