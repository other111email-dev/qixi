// The package index must hand out the shared cell search (D0469), not the older shell one it replaced: a named
// re-export in index.ts shadows an `export *`, which gave Zhinü's page search the old page rows (batch 26 mockup check).
import { expect, it } from "vitest";
import * as index from "../index.ts";
import * as shared from "./cell-search.ts";

it("the index exports the shared cell search's functions", () => {
  for (const name of Object.keys(shared)) expect((index as Record<string, unknown>)[name], name).toBe((shared as Record<string, unknown>)[name]);
});
