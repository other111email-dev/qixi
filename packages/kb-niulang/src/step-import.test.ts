/**
 * Import STEP… (batch 17 item 4, Niulang D0120) through the session: a STEP file's bytes come in as a new part in a
 * project, its body is the file as it is (no tree), it shows in items.list and item.get; a file that isn't STEP is refused.
 */
import { cpSync, existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import type { NiulangSessionMethods } from "@niulang/core";
import { serverEngine } from "@niulang/engine";
import { type Actor, connectSession, type Methods } from "@zhinu/core";
import { serve } from "@zhinu/server";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { NIULANG_ADDON_ID, niulangAddon } from "./session-addon.ts";

const ben: Actor = { kind: "human", id: "Ben" };
const join_ = (url: string, a: Actor) => connectSession<Methods & NiulangSessionMethods>(url, a, WebSocket as never);
const FIXTURE = fileURLToPath(new URL("../../../fixtures/niulang/ecc83-kb", import.meta.url));
const LID = "projects/ecc83-pp/ecc83-enclosure/views/3d/imported/lid.step"; // brought in: source (e18)

describe("Import STEP… as a new part", () => {
  let dir: string;
  let url: string;
  let http: Server;
  beforeAll(async () => {
    process.env.ZHINU_FEATURES = NIULANG_ADDON_ID;
    process.env.ZHINU_CONFIG_DIR = mkdtempSync(join(tmpdir(), "niulang-cfg-"));
    dir = mkdtempSync(join(tmpdir(), "niulang-stepimport-"));
    cpSync(FIXTURE, dir, { recursive: true });
    http = await serve(0, {}, { workspace: dir, addons: [niulangAddon()] });
    url = `ws://127.0.0.1:${(http.address() as AddressInfo).port}/rpc`;
  }, 60_000);
  afterAll(() => {
    serverEngine().close();
    http?.close();
    delete process.env.ZHINU_FEATURES;
    rmSync(dir, { recursive: true, force: true });
  });

  it("Ben imports the lid's STEP into the ECC83 project: a new part, its body the file, listed and openable", async () => {
    const b = await join_(url, ben);
    const bytes = readFileSync(join(FIXTURE, LID));
    const r = await b.call("niulang.step.import", { file: "Spare lid.STEP", data: bytes.toString("base64"), project: "ecc83-pp" });
    expect(r).toMatchObject({ item: "spare-lid", body: "body-spare-lid", title: "Spare lid" });
    expect(existsSync(join(dir, r.step))).toBe(true);
    expect(readFileSync(join(dir, r.step)).equals(bytes)).toBe(true);
    const items = await b.call("niulang.items.list", {});
    expect(items.find((i) => i.id === "spare-lid")).toMatchObject({ cellKind: "mechanical", title: "Spare lid", project: { folder: "ecc83-pp" } });
    const it = (await b.call("niulang.item.get", { item: "spare-lid" })) as { bodies?: { body: { id: string } }[] };
    expect(JSON.stringify(it)).toContain("body-spare-lid");
    // The same file again: the part that is there (Qixi Q0101). A second one only when asked for, by a name of its own.
    const again = await b.call("niulang.step.import", { file: "Lid from Mei.step", data: bytes.toString("base64") });
    expect(again).toMatchObject({ item: "spare-lid", body: "body-spare-lid", step: r.step, there: { cell: "spare-lid", why: "file" } });
    const more = { file: "Spare lid.step", data: bytes.toString("base64"), project: "ecc83-pp", another: true };
    await expect(b.call("niulang.step.import", more)).rejects.toMatchObject({ there: { cell: "spare-lid", why: "name" } });
    expect((await b.call("niulang.step.import", { ...more, title: "Lid for the bench" })).item).toBe("lid-for-the-bench");
    // A typed name isn't a wish for a copy: the form is told, and asks.
    await expect(b.call("niulang.step.import", { file: "Lid.step", title: "My lid", named: true, data: bytes.toString("base64") })).rejects.toMatchObject({ message: expect.stringMatching(/already here as "Lid for the bench".*make another one under the name you typed/), there: { cell: "lid-for-the-bench", why: "file" } });
    // Another file under the name: refused, and theirs is as it was.
    await expect(b.call("niulang.step.import", { file: "Spare lid.step", project: "ecc83-pp", data: Buffer.concat([bytes, Buffer.from("\n")]).toString("base64") })).rejects.toMatchObject({ there: { cell: "spare-lid" } });
    expect(readFileSync(join(dir, r.step)).equals(bytes)).toBe(true);
    b.close();
  }, 60_000);

  it("a file that isn't STEP is refused, saying so", async () => {
    const b = await join_(url, ben);
    await expect(b.call("niulang.step.import", { file: "notes.step", data: Buffer.from("hello").toString("base64") })).rejects.toThrow(/isn't a STEP file/);
    b.close();
  });
});
