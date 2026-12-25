/** What a person typed is never lost or saved over someone else's change without their word (D0534). */
import { type LiveState, type TextFile } from "@zhinu/core";
import { afterEach, describe, expect, it, vi } from "vitest";
import { workspaceWith } from "../examples.ts";
import { allDrafts, draftOf, drop, keepMine, mayLose, save, type TextPlace, type } from "./drafts.ts";
import { lastWords } from "./EditParts.tsx";
import { programPlace } from "./program-place.ts";
import { runOf, runsThisText } from "./use-live.ts";

// role.ts reads the page's address when it loads.
vi.hoisted(() => vi.stubGlobal("location", { search: "", href: "http://localhost/" }));

/** A file on a server that refuses a save which read another text. */
const server = (text: string) => {
  const s = { text, wait: undefined as Promise<void> | undefined, get file(): TextFile { return { text: s.text, hash: `h:${s.text}` }; } };
  const place = (key: string, cell = "my/a"): TextPlace => ({
    key, name: "a.ino", cell, cellName: "A",
    write: async (t, hash) => {
      await s.wait;
      if (hash !== s.file.hash) throw new Error("a.ino was changed since you read it");
      s.text = t;
      return s.file;
    },
  });
  return { s, place };
};
afterEach(() => drop(...allDrafts().map((d) => d.place.key)));

describe("text that isn't saved", () => {
  it("is a draft only while it differs from the file", () => {
    const { s, place } = server("one");
    type(place("k"), "one!", s.file);
    expect(allDrafts()).toHaveLength(1);
    type(place("k"), "one", s.file);
    expect(allDrafts()).toHaveLength(0);
  });
  it("is refused over a change it didn't see, stays, and is written once the person chose it", async () => {
    const { s, place } = server("one");
    type(place("k"), "mine", s.file);
    s.text = "theirs";
    await expect(save("k")).rejects.toThrow(/was changed/);
    expect([s.text, draftOf("k")?.text]).toEqual(["theirs", "mine"]);
    // Typing on is no choice.
    type(place("k"), "mine 2", s.file);
    await expect(save("k")).rejects.toThrow(/was changed/);
    keepMine("k", s.file);
    await save("k");
    expect([s.text, allDrafts().length]).toEqual(["mine 2", 0]);
  });
  it("what is typed while a save is on its way stays unsaved, over the saved one", async () => {
    const { s, place } = server("one");
    let go = () => {};
    s.wait = new Promise((ok) => (go = ok));
    type(place("k"), "two", s.file);
    const saving = save("k");
    expect(save("k")).toBe(saving);
    type(place("k"), "three", s.file);
    go();
    await saving;
    expect(s.text).toBe("two");
    expect(draftOf("k")).toMatchObject({ text: "three", base: "two", hash: "h:two" });
    await save("k");
    expect(s.text).toBe("three");
  });
  it("a change that comes right after the save is a conflict, not what was saved (review 15, 1)", async () => {
    const f = { text: "one", hash: "h:one" }, now = () => ({ ...f });
    const client = {
      call: async (m: string, p: { files?: Record<string, string>; fileHashes?: Record<string, string> }) => {
        if (m === "code.read") return now();
        if (p.fileHashes!["a.ino"] !== f.hash) throw new Error("a.ino was changed since you read it");
        Object.assign(f, { text: p.files!["a.ino"]!, hash: `h:${p.files!["a.ino"]!}` });
        const wrote = { "a.ino": { hash: f.hash } };
        Object.assign(f, { text: "theirs", hash: "h:theirs" }); // an agent, before the page asks anything more
        return { wrote };
      },
    } as never;
    const place = programPlace(client, { cell: "my/a", cellName: "A", program: "main", file: "a.ino" });
    type(place, "mine", now());
    const saving = save(place.key);
    type(place, "mine, and more", f);
    expect(await saving).toMatchObject({ text: "mine", hash: "h:mine" });
    expect(draftOf(place.key)!.hash).not.toBe(f.hash);
    await expect(save(place.key)).rejects.toThrow(/was changed/);
    expect(f.text).toBe("theirs");
  });
  it("closing asks, and only a yes forgets it", () => {
    const { s, place } = server("one");
    type(place("k"), "two", s.file);
    const asked: string[] = [], win = (yes: boolean) => ({ confirm: (t?: string) => (asked.push(t ?? ""), yes) });
    expect(mayLose(allDrafts(), win(false))).toBe(false);
    expect(allDrafts()).toHaveLength(1);
    expect(mayLose(allDrafts(), win(true))).toBe(true);
    expect(mayLose(allDrafts(), win(false))).toBe(true);
    expect(asked).toEqual(Array(2).fill("a.ino isn't saved. Close it and lose what you typed?"));
  });
  it("says who changed a file last, and not when something else did since", () => {
    const written = { by: { kind: "human" as const, id: "Ben" }, at: "2026-12-25T09:12:33Z", why: "quieter" };
    expect(lastWords({ text: "", hash: "", written })).toBe("Last changed by Ben, 2026-12-25 09:12 UTC: quieter");
    expect(lastWords({ text: "", hash: "", written: { ...written, since: true } })).toMatch(/^Changed outside Qixi since Ben/);
  });
});

describe("whose run it is", () => {
  const run = (over: Partial<LiveState>) => ({ id: "1", program: "main", ...over }) as LiveState;
  it("another cell's isn't this one's, whatever its program is called (review 5)", () => {
    expect(runOf(run({ cell: "my/a" }), "my/b")).toBeNull();
    expect(runOf(run({ cell: "my/a" }), "my/a")).toMatchObject({ id: "1" });
    expect(runOf(null, "my/a")).toBeNull();
  });
  it("its lines are this text's only when it was built from it (review 8)", () => {
    expect(runsThisText(run({ sourceHash: "x" }), { sourceHash: "y" })).toBe(false);
    expect(runsThisText(run({ sourceHash: "x" }), { sourceHash: "x" })).toBe(true);
  });
});

it("a cell added to the Workspace leaves what was added meanwhile (review 15)", async () => {
  const client = { call: async () => ({ workspace: { zhinu: ["my/a", "my/new-meanwhile"] } }) } as never;
  expect(await workspaceWith(client, "my/b")).toEqual(["my/a", "my/new-meanwhile", "my/b"]);
  expect(await workspaceWith(client, "my/a")).toBeUndefined();
});
