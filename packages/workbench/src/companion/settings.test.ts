// The package's companion settings and Zhinü's (`@zhinu/core`) are one shape with one set of defaults (D0235).
import { COMPANION_DEFAULTS as CORE } from "@zhinu/core";
import { describe, expect, it } from "vitest";
import { COMPANION_DEFAULTS } from "./settings.ts";

describe("companion settings", () => {
  it("has the same defaults as Zhinü's core", () => expect(COMPANION_DEFAULTS).toEqual(CORE));
});
