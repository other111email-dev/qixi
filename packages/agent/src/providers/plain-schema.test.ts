/** What Google is told of a tool's arguments (Qixi Q0210). */
import { expect, it } from "vitest";
import { ChatTools } from "../tool-search.ts";
import { TOOLS } from "../tools.ts";
import { googleTool, plainSchema, toolsForGoogle } from "./plain-schema.ts";

const NOT_SHOWN = /"(\$schema|const|oneOf|additionalProperties|pattern|default|propertyNames|maxLength|format)":/;

it("every tool that goes with each request is told in words Google's page shows, with its arguments' names and what must be there", () => {
  const t = new ChatTools({ byCall: true });
  t.begin(TOOLS);
  expect(t.small.length).toBeGreaterThan(10);
  for (const x of t.small) {
    const p = plainSchema(x.schema);
    expect(JSON.stringify(p), x.name).not.toMatch(NOT_SHOWN);
    expect(Object.keys((p["properties"] ?? {}) as object), x.name).toEqual(Object.keys((x.schema["properties"] ?? {}) as object));
    expect(p["required"], x.name).toEqual(x.schema["required"]);
  }
});

it("no object is without names for what is in it: no arguments, no `parameters`; call_tool's are JSON in words", () => {
  const empty = (s: unknown): boolean => !!s && typeof s === "object" && (((s as { type?: unknown }).type === "object" && !Object.keys((s as { properties?: object }).properties ?? {}).length) || Object.values(s).some(empty));
  expect(toolsForGoogle().filter(empty)).toEqual([]);
  expect(googleTool({ name: "x", description: "d", schema: { type: "object", properties: {} } })).toEqual({ type: "function", function: { name: "x", description: "d" } });
  const t = new ChatTools({ byCall: true });
  t.begin(TOOLS);
  const call = googleTool(t.small.find((x) => x.name === "call_tool")!).function.parameters as { properties: Record<string, { type: string }>; required: string[] };
  expect([call.properties["name"]!.type, call.properties["arguments"]!.type, call.required]).toEqual(["string", "string", ["name", "arguments"]]);
  expect(t.meant("call_tool", { name: "export_pdf", arguments: '{"id":"a"}' })).toEqual({ name: "export_pdf", args: { id: "a" } });
});

it("choices and defaults are said, not lost", () => {
  expect(plainSchema({ type: "number", default: 0, description: "Turn", anyOf: [{ type: "number", const: 0 }, { type: "number", const: 90 }] })).toEqual({ type: "number", description: "Turn One of: 0, 90. Without it: 0." });
  expect(plainSchema({ anyOf: [{ type: "string", const: "a" }, { type: "string", const: "b" }] })).toEqual({ type: "string", enum: ["a", "b"] });
  expect(plainSchema({ type: "array", items: { oneOf: [{ type: "object", properties: { default: { type: "string", const: "x" } }, required: ["default"] }, { type: "string", pattern: "^a" }] } })).toEqual({ type: "array", items: { anyOf: [{ type: "object", properties: { default: { type: "string", enum: ["x"] } }, required: ["default"] }, { type: "string" }] } });
});
