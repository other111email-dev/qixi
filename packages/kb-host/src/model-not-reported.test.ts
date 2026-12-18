/**
 * Batch 33 c8 (g13 pilot, gap 9): a library entry an agent wrote without its model id is listed by `kb check`
 * (`model-not-reported`), in either provenance shape (the session's `createdBy` actor, the knowledge base writer's
 * `origin: ai` + `model`); the bridge takes the model from ZHINU_AGENT_MODEL (id-shaped only; ANTHROPIC_MODEL isn't read, review H fix 3).
 */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { agentModelFromEnv, modelReported } from "@zhinu/core";
import { afterEach, expect, it } from "vitest";
import { modelNotReportedFindings } from "./cell-index.ts";

const dirs: string[] = [];
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

function kb(): string {
  const d = mkdtempSync(join(tmpdir(), "zhinu-c8-"));
  dirs.push(d);
  writeFileSync(join(d, "zhinu.md"), "---\nkind: knowledge-base\nschemaVersion: 12\ntitle: c8\n---\n");
  return d;
}
const readme = (id: string, prov: string) => `---\nid: ${id}\nkind: cell\nschemaVersion: 3\ntitle: ${id}\nlibrary: parts\nprovenance:\n${prov}\n---\n`;
const agent = (model: string) => `  origin: ai\n  createdBy:\n    kind: agent\n    id: claude-code-1\n    model: ${model}\n    provider: x\n  createdAt: 2026-12-11T00:00:00Z\n  verification:\n    level: unverified\n    stale: false\n    history: []`;

it("modelReported and the bridge's model from the environment", () => {
  expect(modelReported("claude-opus-5-5")).toBe(true);
  for (const m of ["", "  ", "unknown", "claude-code 2.1.325, model not reported", undefined, 3]) expect(modelReported(m)).toBe(false);
  expect(agentModelFromEnv({ ZHINU_AGENT_MODEL: "claude-opus-5-5", ANTHROPIC_MODEL: "claude-sonnet-5-5" })).toBe("claude-opus-5-5");
  // .mcp.json passes ZHINU_AGENT_MODEL through, empty when unset. ANTHROPIC_MODEL is a setting, not proof: never read (review H fix 3).
  expect(agentModelFromEnv({ ZHINU_AGENT_MODEL: "", ANTHROPIC_MODEL: "claude-sonnet-5-5" })).toBeUndefined();
  expect(agentModelFromEnv({ ZHINU_AGENT_MODEL: "", ANTHROPIC_MODEL: "" })).toBeUndefined();
  expect(agentModelFromEnv({ ZHINU_AGENT_MODEL: " qwen3-coder:30b " })).toBe("qwen3-coder:30b");
  // Only id-shaped values: no ARN (an AWS account id), no sentence, nothing huge.
  for (const m of ["arn:aws:bedrock:us-east-1:123456789012:inference-profile/x", "opus please", "x".repeat(200), "sonnet[1m]"]) expect(agentModelFromEnv({ ZHINU_AGENT_MODEL: m })).toBeUndefined();
});

it("kb check lists library entries an agent wrote without its model, and nothing else", () => {
  const d = kb();
  const lib = (cell: string) => {
    const p = join(d, "libraries/parts", cell);
    mkdirSync(join(p, "views/models/fitted"), { recursive: true });
    return p;
  };
  // 1. README by an agent with the model marked not reported; its model entry in the writer's shape without a model.
  const a = lib("ldr");
  writeFileSync(join(a, "README.md"), readme("ldr", agent("claude-code 2.1.325, model not reported")));
  writeFileSync(join(a, "views/models/fitted/entry.json"), JSON.stringify({ id: "m", provenance: { origin: "ai", by: "claude-code (model not reported)", date: "x", verification: { level: "unverified" } } }));
  // derived/ is never read.
  mkdirSync(join(a, "views/3d/derived"), { recursive: true });
  writeFileSync(join(a, "views/3d/derived/x.json"), JSON.stringify({ provenance: { origin: "ai" } }));
  // 2. A library cell with the model given, and one made by a person: nothing.
  writeFileSync(join(lib("ok"), "README.md"), readme("ok", agent("claude-opus-5-5")));
  writeFileSync(join(lib("ben"), "README.md"), readme("ben", "  origin: human\n  createdBy:\n    kind: human\n    id: Ben\n  createdAt: x\n  verification:\n    level: unverified\n    stale: false\n    history: []"));
  // 3. A jsonl with two unreported nodes, one nested (a 3D view's header holds its bodies' provenance).
  writeFileSync(join(lib("ok"), "views/models/fitted/x.jsonl"), [{ id: "a", provenance: { origin: "ai", model: "unknown" } }, { id: "b", bodies: { x: { prov: 1, provenance: { origin: "ai" } } } }, { id: "c", provenance: { origin: "ai", model: "claude-opus-5-5" } }].map((x) => JSON.stringify(x)).join("\n") + "\n");
  // 4. A project cell made the same way is not a library entry: not listed.
  mkdirSync(join(d, "projects/p/bench"), { recursive: true });
  writeFileSync(join(d, "projects/p/README.md"), "---\nid: p\nkind: project\nschemaVersion: 1\ntitle: p\n---\n");
  writeFileSync(join(d, "projects/p/bench/README.md"), readme("bench", agent("claude-code 2.1.325, model not reported")).replace("library: parts\n", ""));

  const f = modelNotReportedFindings(d);
  expect(f.map((x) => x.path).sort()).toEqual(["libraries/parts/ldr/README.md", "libraries/parts/ldr/views/models/fitted/entry.json", "libraries/parts/ok/views/models/fitted/x.jsonl"]);
  expect(f.every((x) => x.severity === "warning" && x.code === "model-not-reported")).toBe(true);
  expect(f.find((x) => x.path.endsWith("x.jsonl"))!.message).toMatch(/^2 records written by an agent that didn't report its model/);
  expect(f[0]!.message).toMatch(/ZHINU_AGENT_MODEL/);
});
