/** The knowledge base MCP server over stdio, driven by the official MCP client (D0109). */
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { newKbFiles } from "@zhinu/kb";
import { initKb } from "@zhinu/kb-host";
import { afterAll, beforeAll, expect, it } from "vitest";

let mcp: Client;
let root = "";
const FILES: Record<string, string> = {
  "facts.json": JSON.stringify({ f1: { id: "f1", kind: "expected", about: { net: "n1", alias: "VIN" }, text: "VIN is 12 V" } }),
  "captures/ramp.csv": "t,v\n",
  "captures/ramp.csv.json": JSON.stringify({ id: "cap-1", kind: "capture", about: [{ net: "n1", alias: "VIN" }, { unit: "0042" }] }),
  "notes.md": "# Notes\n\nVIN droops on 0042, see [the capture](captures/ramp.csv \"cap-1\") and [old](old.md).\n",
};

beforeAll(async () => {
  root = mkdtempSync(join(tmpdir(), "zhinu-kb-mcp-"));
  for (const [p, t] of Object.entries(FILES)) {
    mkdirSync(join(root, p, ".."), { recursive: true });
    writeFileSync(join(root, p), t);
  }
  mcp = new Client({ name: "zhinu-test-client", version: "1.0.0" });
  await mcp.connect(new StdioClientTransport({
    command: process.execPath,
    args: ["--no-warnings", join(import.meta.dirname, "kb-main.ts"), "--root", root],
    env: { ...process.env, ZHINU_CACHE_DIR: mkdtempSync(join(tmpdir(), "zhinu-cache-")) } as Record<string, string>,
  }));
}, 30_000);
afterAll(async () => {
  await mcp.close();
});

const call = async (name: string, args: Record<string, unknown> = {}) => {
  const r = (await mcp.callTool({ name, arguments: args })) as { content: { text: string }[] };
  return r.content.map((c) => c.text).join("\n");
};

it("teaches the agent how the knowledge base works in its instructions", () => {
  expect(mcp.getInstructions()).toMatch(/Working in a Zhinü knowledge base/);
});

it("lists the tools", async () => {
  expect((await mcp.listTools()).tools.map((t) => t.name).sort()).toEqual(["kb_about", "kb_check", "kb_fix_links", "kb_metrics", "kb_search", "kb_show", "kb_write"]);
});

it("answers 'everything about VIN' in one call, across files that don't link to each other", async () => {
  const t = await call("kb_about", { ref: "VIN" });
  expect(t).toMatch(/subject net:n1 \(VIN\)/);
  expect(t).toMatch(/capture:\n  \[cap-1\]/);
  expect(t).toMatch(/expected:\n  \[f1\]/);
});

it("shows backlinks and mentions, checks the tree, and doesn't write into the folder", async () => {
  expect(await call("kb_show", { ref: "cap-1" })).toMatch(/points here[\s\S]*links-to ← Notes/);
  expect(await call("kb_check")).toMatch(/1 broken[\s\S]*notes\.md/);
  expect(await call("kb_search", { text: "ramp" })).toMatch(/cap-1/);
  expect(readdirSync(root).sort()).toEqual(["captures", "facts.json", "notes.md"]);
});

it("refuses to write into a folder that isn't a Zhinü knowledge base", async () => {
  const r = (await mcp.callTool({ name: "kb_write", arguments: { path: "x.md", node: { id: "x", kind: "note" } } })) as { content: { text: string }[]; isError?: boolean };
  expect(r.isError).toBe(true);
  expect(r.content[0]!.text).toMatch(/isn't a Zhinü knowledge base/);
});

it("writes into a knowledge base as this agent, with problems and their fixes in the answer", async () => {
  const kbRoot = mkdtempSync(join(tmpdir(), "zhinu-kb-mcp-w-"));
  initKb(kbRoot, newKbFiles("T"));
  const client = new Client({ name: "zhinu-test-client", version: "1.0.0" });
  await client.connect(new StdioClientTransport({
    command: process.execPath,
    args: ["--no-warnings", join(import.meta.dirname, "kb-main.ts"), "--root", kbRoot, "--model", "test-model", "--provider", "vitest (not an AI)", "--on-behalf-of", "Ben"],
    env: { ...process.env, ZHINU_CACHE_DIR: mkdtempSync(join(tmpdir(), "zhinu-cache-")) } as Record<string, string>,
  }));
  try {
    const r = (await client.callTool({ name: "kb_write", arguments: { path: "units/0042/notes.md", node: { id: "n1", kind: "expected" }, body: "VIN is 12 V" } })) as { content: { text: string }[] };
    expect(r.content[0]!.text).toMatch(/^Created n1 in units\/0042\/notes\.md\. Written, but it brings 1 problem/);
    expect(readFileSync(join(kbRoot, "units/0042/notes.md"), "utf8")).toMatch(/by: test-model[\s\S]*provider: vitest \(not an AI\)[\s\S]*on_behalf_of: Ben/);
    const m = (await client.callTool({ name: "kb_metrics", arguments: {} })) as { content: { text: string }[] };
    expect(m.content[0]!.text).toMatch(/1 writes .* by 1 writer\(s\): test-model[\s\S]*outside-home 1/);
  } finally {
    await client.close();
  }
}, 30_000); // starts its own MCP server process
