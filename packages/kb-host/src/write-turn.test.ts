/** Writes at the same moment: none is lost, none waits for ever (batch 46 item 1; write-turn.ts). */
import { existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { newKbFiles, type Writer } from "@zhinu/kb";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { initKb, inTurn, openKb, WRITE_TURN, writeNode, writeNodes } from "./index.ts";

const BEN: Writer = { kind: "human", id: "Ben" };
const DIR = "projects/box/box/knowledge", FACTS = `${DIR}/facts.jsonl`;
const fact = (id: string, path = FACTS) => ({ path, node: { id, kind: "fact", text: `text of ${id}` } });
const limits = { ...WRITE_TURN };
let root: string;
const ids = (path = FACTS) => readFileSync(join(root, path), "utf8").split("\n").filter(Boolean).map((l) => (JSON.parse(l) as { id: string }).id).filter(Boolean).sort();
const block = () => {
  const p = join(root, "_kb/ownership.md"), t = readFileSync(p, "utf8").replace(/^mode: warn$/m, "mode: block");
  expect(t).toMatch(/^mode: block$/m);
  writeFileSync(p, t);
};
/** An open that does something once, while the write is being checked. */
const during = (f: () => unknown): typeof openKb => {
  let done = false;
  return async (r, o) => {
    if ((o?.override || o?.overrides) && !done) (done = true), await f();
    return openKb(r, o);
  };
};

beforeEach(() => {
  process.env.ZHINU_CACHE_DIR = mkdtempSync(join(tmpdir(), "zhinu-cache-"));
  root = join(mkdtempSync(join(tmpdir(), "zhinu-turn-")), "kb");
  initKb(root, newKbFiles("T"));
  mkdirSync(join(root, DIR), { recursive: true });
});
afterEach(() => void Object.assign(WRITE_TURN, limits));

describe("writes at the same moment", () => {
  for (const mode of ["warn", "block"]) {
    it(`${mode} mode: single writes and batches into one file are all kept`, async () => {
      if (mode === "block") block();
      const rs = await Promise.all([writeNode(root, fact("a"), BEN), writeNodes(root, [fact("b"), fact("c")], BEN), writeNode(root, fact("d"), BEN), writeNodes(root, [fact("e"), fact("f")], BEN)]);
      expect(rs.flat().map((r) => r.written)).toEqual(Array(6).fill(true));
      expect(ids()).toEqual(["a", "b", "c", "d", "e", "f"]);
    });

    it(`${mode} mode: a file changed by hand during the check keeps that change`, async () => {
      if (mode === "block") block();
      await writeNode(root, fact("a"), BEN);
      const open = during(() => writeFileSync(join(root, FACTS), `${readFileSync(join(root, FACTS), "utf8")}${JSON.stringify({ id: "hand", kind: "fact", text: "by hand" })}\n`));
      expect((await writeNode(root, fact("b"), BEN, { open })).written).toBe(true);
      expect(ids()).toEqual(["a", "b", "hand"]);
    });
  }

  it("an id taken by the write before is refused in another file", async () => {
    const rs = await Promise.all([writeNode(root, fact("a"), BEN), writeNode(root, fact("a", "projects/box/lid/knowledge/facts.jsonl"), BEN)]);
    expect(rs.map((r) => r.written)).toEqual([true, false]);
  });

  it("an error stops only its own write", async () => {
    const broken: typeof openKb = async () => { throw new Error("disk gone"); };
    const [bad, good] = await Promise.allSettled([writeNode(root, fact("a"), BEN, { open: broken }), writeNode(root, fact("b"), BEN)]);
    expect([bad!.status, good!.status]).toEqual(["rejected", "fulfilled"]);
    expect(ids()).toEqual(["b"]);
  });

  it("a write that hangs is passed after the limit; if it goes on later, nothing is lost", async () => {
    WRITE_TURN.ms = 50;
    let goOn!: () => void;
    const hang = new Promise<void>((r) => (goOn = r));
    const slow = writeNode(root, fact("slow"), BEN, { open: during(() => hang) });
    expect((await writeNode(root, fact("next"), BEN)).written).toBe(true);
    expect(ids()).toEqual(["next"]);
    goOn();
    expect((await slow).written).toBe(true);
    expect(ids()).toEqual(["next", "slow"]);
  });

  it("a folder moved while the write waits, or is checked, isn't made again", async () => {
    const move = () => renameSync(join(root, "projects/box/box"), join(root, "projects/box/moved"));
    const first = writeNode(root, fact("a", "projects/box/lid/knowledge/facts.jsonl"), BEN, { open: during(move) });
    await expect(Promise.all([first, writeNode(root, fact("b"), BEN)])).rejects.toThrow(/moved or deleted while this write waited/);
    expect(existsSync(join(root, "projects/box/box"))).toBe(false);

    mkdirSync(join(root, DIR), { recursive: true });
    const away = () => renameSync(join(root, "projects/box/box"), join(root, "projects/box/moved2"));
    await expect(writeNode(root, fact("c"), BEN, { open: during(away) })).rejects.toThrow(/moved or deleted/);
    expect(existsSync(join(root, "projects/box/box"))).toBe(false);
  });

  it("two commands that read and then write, one message after the other, don't read the same", async () => {
    // As the next free serial is found: the second message is taken only when the first command is through.
    const next = async () => {
      const file = join(root, FACTS), n = existsSync(file) ? readFileSync(file, "utf8").split("\n").filter((l) => l.includes('"n-')).length : 0;
      await writeNode(root, fact(`n-${n}`), BEN);
      return n;
    };
    const message = () => new Promise<number>((done, no) => void setImmediate(() => void next().then(done, no)));
    expect(await Promise.all([message(), message(), message()])).toEqual([0, 1, 2]);
  });

  for (const when of ["while it waits", "during its first open", "during its check"]) {
    it(`a cell with no knowledge folder yet, moved ${when}, isn't made again`, async () => {
      const cell = join(root, "projects/box/bare"), path = "projects/box/bare/knowledge/facts.jsonl";
      mkdirSync(cell);
      writeFileSync(join(cell, "README.md"), "---\nid: bare\n---\n");
      const move = () => renameSync(cell, join(root, "projects/box/away"));
      let opens = 0;
      const first: typeof openKb = async (r, o) => { const k = await openKb(r, o); if (!opens++) move(); return k; };
      const asked = when === "while it waits"
        ? Promise.all([writeNode(root, fact("a"), BEN, { open: during(move) }), writeNode(root, fact("b", path), BEN)])
        : writeNode(root, fact("b", path), BEN, { open: when === "during its check" ? during(move) : first });
      await expect(asked).rejects.toThrow(/moved or deleted while this write waited/);
      expect(existsSync(cell)).toBe(false);
    });
  }

  it("a file that never stops changing: said, nothing written", async () => {
    WRITE_TURN.tries = 3;
    let n = 0;
    const open: typeof openKb = async (r, o) => {
      if (o?.overrides) writeFileSync(join(root, FACTS), `${JSON.stringify({ id: `hand${n++}`, kind: "fact", text: "x" })}\n`);
      return openKb(r, o);
    };
    await expect(writeNode(root, fact("a"), BEN, { open })).rejects.toThrow(/kept changing/);
    expect(ids()).toEqual(["hand2"]);
  });

  it("other knowledge bases don't wait", async () => {
    let end!: () => void;
    const held = inTurn("one", () => new Promise<void>((r) => (end = r)));
    expect(await inTurn("two", async () => 2)).toBe(2);
    end();
    await held;
  });
});
