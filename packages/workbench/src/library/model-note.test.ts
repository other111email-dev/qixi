// Batch 37 s2: a library entry an agent made or changed without reporting its model is tagged "model not reported"
// in the Library view; one with its model recorded, or made by a person, isn't.
import { expect, it } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { agentsWithoutModel, ModelNotReported } from "./model-note.tsx";

const ben = { kind: "human", id: "Ben" } as const;
const bare = { kind: "agent", id: "claude-code-ab12", model: "claude-code 2.1.325, model not reported", provider: "claude-code 2.1.325 (model not reported)", onBehalfOf: "Ben" } as const;
const named = { kind: "agent", id: "claude-code-cd34", model: "claude-opus-5-5", provider: "anthropic (cloud)" } as const;

it("finds the agents whose model isn't recorded", () => {
  expect(agentsWithoutModel({ createdBy: ben })).toEqual([]);
  expect(agentsWithoutModel({ createdBy: ben, modifiedBy: named })).toEqual([]);
  expect(agentsWithoutModel({ createdBy: ben, modifiedBy: bare })).toEqual([bare]);
  expect(agentsWithoutModel({ createdBy: bare, modifiedBy: bare })).toEqual([bare]);
  expect(agentsWithoutModel({ createdBy: { ...named, id: "x", model: "unknown" } })).toHaveLength(1);
  expect(agentsWithoutModel(undefined)).toEqual([]);
});

it("shows the tag only when a model is missing", () => {
  expect(renderToStaticMarkup(createElement(ModelNotReported, { provenance: { createdBy: ben, modifiedBy: named } }))).toBe("");
  const html = renderToStaticMarkup(createElement(ModelNotReported, { provenance: { createdBy: ben, modifiedBy: bare } }));
  expect(html).toContain("model not reported");
  expect(html).toContain('class="badge badge-warn"');
  expect(html).toContain("claude-code 2.1.325 (model not reported)");
});
