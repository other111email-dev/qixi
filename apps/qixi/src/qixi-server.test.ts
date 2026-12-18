/**
 * The Qixi server (Zhinü D0251): one process, one session over one workspace for both apps. A Zhinü design
 * and Niulang's items in the same workspace; each app's session map drawn for it (D0254); both apps' pages.
 */
import { cpSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { NiulangSessionMethods } from "@niulang/core";
import { type Actor, connectSession, type Methods } from "@zhinu/core";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { appFor, NIULANG_BASE, type QixiServer, REPO, startQixiServer } from "./qixi-server.ts";

process.env.ZHINU_CONFIG_DIR = mkdtempSync(join(tmpdir(), "qixi-cfg-"));
process.env.ZHINU_FEATURES = "niulang,session-map";

const ben: Actor = { kind: "human", id: "Ben" };

/** A throwaway workspace: Niulang's demo knowledge base, as if merged into a Zhinü workspace (D0253). */
function workspace(): string {
  const ws = join(mkdtempSync(join(tmpdir(), "qixi-ws-")), "Qixi Designs");
  cpSync(join(REPO, "fixtures/niulang/ecc83-kb"), ws, { recursive: true });
  return ws;
}

describe("which app a path is for", () => {
  it("Niulang's base and the knowledge base's files go to Niulang, the rest to Zhinü", () => {
    expect(appFor("/niulang/")).toBe("niulang");
    expect(appFor("/niulang/src/main.tsx")).toBe("niulang");
    expect(appFor("/kb-file/products/ecc83-pp/mechanical/board.step")).toBe("niulang");
    expect(appFor("/")).toBe("zhinu");
    expect(appFor("/api/whoami")).toBe("zhinu");
    expect(appFor("/niulangish")).toBe("zhinu");
  });
});

describe("one session for both apps", () => {
  let s: QixiServer;
  let url: string;
  beforeAll(async () => {
    s = await startQixiServer({ port: 0, workspace: workspace(), pages: false });
    url = `ws://127.0.0.1:${s.port}/rpc`;
  });
  afterAll(() => s.close());

  it("Zhinü and Niulang connections share the workspace; each app sees its own session map", async () => {
    const z = await connectSession<Methods & NiulangSessionMethods>(url, ben, WebSocket as never);
    const n = await connectSession<Methods & NiulangSessionMethods>(url, ben, WebSocket as never, 5000, { app: "niulang" });
    // Niulang's items, asked from either app's connection (one session, one workspace).
    const fromN = await n.call("niulang.items.list", {});
    const fromZ = await z.call("niulang.items.list", {});
    expect(JSON.stringify(fromN)).toMatch(/ecc83-pp/);
    expect(fromZ).toEqual(fromN);
    // Zhinü's designs from the same session.
    expect(Array.isArray(await z.call("cells.list", {}))).toBe(true);

    const zm = await z.call("session.map", {});
    const nm = await n.call("session.map", {});
    expect(zm.nodes.find((x) => x.id === "server")?.title).toBe("Qixi server");
    expect(zm.nodes.map((x) => x.id)).toContain("out:schematic");
    const nids = nm.nodes.map((x) => x.id);
    for (const id of ["out:schematic", "out:board", "out:kicad"]) expect(nids).not.toContain(id);
    expect(nids).toContain("out:mechanical");
    // Ben's Zhinü connection and his Niulang one are two boxes (different apps); Niulang's says so.
    expect(nm.nodes.filter((x) => x.kind === "client" && / · niulang$/.test(x.subtitle ?? "")).length).toBe(1);
    z.close();
    n.close();
  });

  it("answers plain HTTP with what it is", async () => {
    const r = await fetch(`http://127.0.0.1:${s.port}/`);
    expect(await r.text()).toMatch(/Qixi server/);
    const who = await fetch(`http://127.0.0.1:${s.port}/api/whoami`);
    expect(who.ok).toBe(true);
  });
});

// Starts both apps' Vite servers (middleware mode) for a few seconds: run through scripts/safe-run.sh.
describe.skipIf(process.env.QIXI_SKIP_PAGES === "1")("both apps' pages from the one server", () => {
  let s: QixiServer;
  let base: string;
  beforeAll(async () => {
    s = await startQixiServer({ port: 0, workspace: workspace() });
    base = `http://127.0.0.1:${s.port}`;
  }, 60_000);
  afterAll(() => s?.close());

  it("serves Zhinü at / and Niulang at /niulang/, each with its own modules", async () => {
    const zhinu = await (await fetch(`${base}/`)).text();
    expect(zhinu).toMatch(/<script type="module" src="\/src\/main\.tsx/);
    const niulang = await (await fetch(`${base}${NIULANG_BASE}`)).text();
    expect(niulang).toMatch(/牛郎|Niulang/);
    expect(niulang).toMatch(/src="\/niulang\/src\/main\.tsx/);
    const mod = await fetch(`${base}${NIULANG_BASE}src/session.ts`);
    expect(mod.ok).toBe(true);
    expect(await mod.text()).toMatch(/connectSession/);
    // /niulang without the slash goes to the page.
    const redirect = await fetch(`${base}/niulang`, { redirect: "manual" });
    expect(redirect.status).toBe(302);
    // Niulang's 3D view reads STEP from the workspace.
    const step = await fetch(`${base}/kb-file/projects/ecc83-pp/ecc83-pp/mechanical/board.step.json`);
    expect(step.status).toBeLessThan(500);
  }, 60_000);
});
