import { fileForYouTag } from "@zhinu/core";
import { describe, expect, it } from "vitest";
import { fileOf } from "./chat/Chat.tsx";
import { firstTime } from "./kb-download.ts";

describe("a file an agent saved for the person", () => {
  const path = "projects/a b/parts/case/views/3d/derived/exports/Case_PLA_0.3mm.gcode", text = `Saved it.\n${fileForYouTag(path)}`;
  const it1 = (name: string, isError = false) => ({ kind: "tool" as const, id: "1", name, args: {}, result: { text, isError } });
  it("is read from the slicing tool's result, whoever runs the chat", () => {
    expect(fileOf(it1("niulang_slice"))).toBe(path);
    expect(fileOf(it1("mcp__zhinu__niulang_slice"))).toBe(path);
  });
  it("never from another tool's, a failed one's, or a path elsewhere", () => {
    expect(fileOf(it1("text_file"))).toBeUndefined();
    expect(fileOf(it1("niulang_slice", true))).toBeUndefined();
    expect(fileOf({ ...it1("niulang_slice"), result: { text: fileForYouTag("../../etc/passwd"), isError: false } })).toBeUndefined();
  });
  it("downloads by itself once, also with the chat open in two windows", () => {
    let kept: string | null = null;
    const store = { getItem: () => kept, setItem: (_: string, v: string) => { kept = v; } };
    expect([firstTime("a", store), firstTime("a", store), firstTime("b", store)]).toEqual([true, false, true]);
  });
});
