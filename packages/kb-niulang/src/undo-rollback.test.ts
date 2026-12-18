/**
 * A failing command puts back what it wrote (batch 34 k1), on the journal itself (no session, no engine):
 * - a tracked command (on the undo stack) that throws after writing restores each file, node by node, removes the files
 *   and folders it made, and is no change to undo;
 * - an untracked one (`atomic`: drawings, exports) the same, and the tracked commands it called leave the stacks with it;
 * - a command that succeeds is unchanged: on the stack (tracked) or not (atomic).
 */
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { UndoJournal } from "./undo.ts";

describe("a failing Niulang command writes nothing (batch 34 k1)", () => {
  let root: string;
  let j: UndoJournal;
  const put = (rel: string, text: string) => {
    j.touch(rel);
    mkdirSync(join(root, rel, ".."), { recursive: true });
    writeFileSync(join(root, rel), text);
  };
  const text = (rel: string) => (existsSync(join(root, rel)) ? readFileSync(join(root, rel), "utf8") : null);
  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), "niulang-rollback-"));
    j = new UndoJournal(root);
    mkdirSync(join(root, "cell"), { recursive: true });
    writeFileSync(join(root, "cell/features.json"), `${JSON.stringify({ a: { id: "a", n: 1 } }, null, 2)}\n`);
  });
  afterEach(() => rmSync(root, { recursive: true, force: true }));

  it("a tracked command that throws puts every file back and leaves nothing to undo", async () => {
    const was = text("cell/features.json");
    await expect(j.track("Ben", () => "added b", async () => {
      put("cell/features.json", `${JSON.stringify({ a: { id: "a", n: 1 }, b: { id: "b", n: 2 } }, null, 2)}\n`);
      put("cell/views/3d/derived/body.step", "ISO-10303-21;");
      put("cell/views/3d/derived/builds.json", "{}\n");
      throw new Error("Not written (this knowledge base is in block mode)");
    })).rejects.toThrow(/block mode/);
    expect(text("cell/features.json")).toBe(was);
    expect(existsSync(join(root, "cell/views"))).toBe(false); // the folders it made go with its files
    expect(j.undo("Ben")).toBeNull();
    expect(j.changes()).toEqual([]);
  });

  it("puts back only its own nodes: another writer's node written meanwhile stays", async () => {
    await expect(j.track("Ben", () => "added b", async () => {
      put("cell/features.json", `${JSON.stringify({ a: { id: "a", n: 1 }, b: { id: "b", n: 2 } }, null, 2)}\n`);
      j.wrote("cell/features.json", "b"); // as handlers.ts's write() says after each node it writes
      // Someone else's write lands in the same file (outside this command) before it fails.
      const cur = JSON.parse(text("cell/features.json")!) as Record<string, unknown>;
      writeFileSync(join(root, "cell/features.json"), `${JSON.stringify({ ...cur, c: { id: "c", n: 3 } }, null, 2)}\n`);
      throw new Error("refused");
    })).rejects.toThrow(/refused/);
    expect(Object.keys(JSON.parse(text("cell/features.json")!) as object)).toEqual(["a", "c"]);
  });

  it("a file it made keeps another writer's node: only its own nodes go, the file only when empty (batch 34 review)", async () => {
    await expect(j.track("Ben", () => "added r", async () => {
      put("cell/refs.json", `${JSON.stringify({ r: { id: "r" } }, null, 2)}\n`);
      j.wrote("cell/refs.json", "r");
      const cur = JSON.parse(text("cell/refs.json")!) as Record<string, unknown>;
      writeFileSync(join(root, "cell/refs.json"), `${JSON.stringify({ ...cur, s: { id: "s" } }, null, 2)}\n`);
      throw new Error("refused");
    })).rejects.toThrow(/refused/);
    expect(Object.keys(JSON.parse(text("cell/refs.json")!) as object)).toEqual(["s"]);
    // Alone in a file it made, its node goes and the file with it.
    await expect(j.track("Ben", () => "added t", async () => {
      put("cell/more.json", `${JSON.stringify({ t: { id: "t" } }, null, 2)}\n`);
      j.wrote("cell/more.json", "t");
      throw new Error("refused");
    })).rejects.toThrow(/refused/);
    expect(text("cell/more.json")).toBeNull();
  });

  it("an untracked command that throws is rolled back too, with the tracked commands it called", async () => {
    await expect(j.atomic(async () => {
      await j.track("Ben", () => "named a face", async () => put("cell/refs.json", `${JSON.stringify({ r: { id: "r" } })}\n`));
      put("cell/views/3d/derived/drawings/d.svg", "<svg/>");
      throw new Error("Not written (this knowledge base is in block mode)");
    })).rejects.toThrow(/block mode/);
    expect(text("cell/refs.json")).toBeNull();
    expect(existsSync(join(root, "cell/views"))).toBe(false);
    expect(j.undo("Ben")).toBeNull(); // the named face left the stack with it
  });

  it("a command that succeeds is as before: tracked on the stack, atomic not", async () => {
    await j.atomic(async () => put("cell/views/3d/derived/drawings/d.svg", "<svg/>"));
    expect(text("cell/views/3d/derived/drawings/d.svg")).toBe("<svg/>");
    expect(j.undo("Ben")).toBeNull();
    await j.track("Ben", () => "added b", async () => put("cell/features.json", `${JSON.stringify({ a: { id: "a", n: 1 }, b: { id: "b", n: 2 } }, null, 2)}\n`));
    expect(j.undo("Ben")?.text).toMatch(/^Undid: added b/);
    expect(Object.keys(JSON.parse(text("cell/features.json")!) as object)).toEqual(["a"]);
  });

  it("two writers at once: a failed command leaves a whole file another command wrote since (batch 35 r1, k1 #2)", async () => {
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    const ben = j.track("Ben", () => "rebuilt", async () => {
      put("cell/views/3d/derived/body.step", "Ben's build");
      await gate;
      throw new Error("refused");
    });
    // The agent's command runs meanwhile and rebuilds the same derived file; it succeeds.
    await j.track("agent", () => "rebuilt too", async () => put("cell/views/3d/derived/body.step", "the agent's build"), true);
    release();
    await expect(ben).rejects.toThrow(/refused/);
    expect(text("cell/views/3d/derived/body.step")).toBe("the agent's build");
    expect(j.undo("agent")?.text).toMatch(/rebuilt too/);
  });

  it("A writes, B writes and finishes, A writes again and fails: B's write stays (batch 35 review E #3)", async () => {
    const f = "cell/views/3d/derived/body.step";
    put(f, "first");
    let step!: () => void;
    let release!: () => void;
    const wrote = new Promise<void>((r) => (step = r));
    const gate = new Promise<void>((r) => (release = r));
    const a = j.track("Ben", () => "rebuilt", async () => {
      put(f, "Ben's build");
      step();
      await gate;
      put(f, "Ben's build again"); // A is the last writer now: the old check thought nobody overtook it
      throw new Error("refused");
    });
    await wrote;
    await j.track("agent", () => "rebuilt too", async () => put(f, "the agent's build"), true);
    release();
    await expect(a).rejects.toThrow(/refused/);
    expect(text(f)).toBe("Ben's build again"); // left as it is (logged), not back to "first" over the agent's write
  });

  it("A writes, B writes and fails (put back), then A fails: A puts the file back whole (batch 35 review E #3)", async () => {
    const f = "cell/views/3d/derived/body.step";
    put(f, "first");
    let step!: () => void;
    let release!: () => void;
    const wrote = new Promise<void>((r) => (step = r));
    const gate = new Promise<void>((r) => (release = r));
    const a = j.track("Ben", () => "rebuilt", async () => {
      put(f, "Ben's build");
      step();
      await gate;
      throw new Error("refused A");
    });
    await wrote;
    await expect(j.track("agent", () => "rebuilt too", async () => {
      put(f, "the agent's build");
      throw new Error("refused B");
    }, true)).rejects.toThrow(/refused B/);
    expect(text(f)).toBe("Ben's build");
    release();
    await expect(a).rejects.toThrow(/refused A/);
    expect(text(f)).toBe("first");
  });

  it("a file that can't be put back (a full disk, k1 #3) doesn't stop the others, and the error says which", async () => {
    writeFileSync(join(root, "cell/other.json"), "{}\n");
    mkdirSync(join(root, "locked"), { recursive: true });
    writeFileSync(join(root, "locked/a.txt"), "before");
    const p = j.track("Ben", () => "two files", async () => {
      put("locked/a.txt", "after");
      put("cell/other.json", '{"x":1}\n');
      chmodSync(join(root, "locked/a.txt"), 0o444); // writing it back fails, as a full disk would
      throw new Error("refused");
    });
    try {
      await expect(p).rejects.toThrow(/refused; and these files couldn't be put back as they were: locked\/a\.txt/);
      expect(text("cell/other.json")).toBe("{}\n");
    } finally {
      chmodSync(join(root, "locked/a.txt"), 0o644);
    }
  });
});
