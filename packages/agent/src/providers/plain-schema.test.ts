/** What Google is told of a tool's arguments (Qixi Q0210). */
import { expect, it } from "vitest";
import { ChatTools } from "../tool-search.ts";
import { TOOLS } from "../tools.ts";
import { plainSchema } from "./plain-schema.ts";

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

it("choices and defaults are said, not lost", () => {
  expect(plainSchema({ type: "number", default: 0, description: "Turn", anyOf: [{ type: "number", const: 0 }, { type: "number", const: 90 }] })).toEqual({ type: "number", description: "Turn One of: 0, 90. Without it: 0." });
  expect(plainSchema({ anyOf: [{ type: "string", const: "a" }, { type: "string", const: "b" }] })).toEqual({ type: "string", enum: ["a", "b"] });
  expect(plainSchema({ type: "array", items: { oneOf: [{ type: "object", properties: { default: { type: "string", const: "x" } }, required: ["default"] }, { type: "string", pattern: "^a" }] } })).toEqual({ type: "array", items: { anyOf: [{ type: "object", properties: { default: { type: "string", enum: ["x"] } }, required: ["default"] }, { type: "string" }] } });
});
