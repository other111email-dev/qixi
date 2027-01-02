/** A new part's project names the person an agent made it for (Q0074). */
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { readProjectMeta } from "@zhinu/kb-host";
import { asPerson } from "@zhinu/server/turns";
import { expect, it } from "vitest";
import { newItemDir } from "./project.ts";

it("an agent's new part is its person's; a person's own names them once", () => {
  const root = mkdtempSync(join(tmpdir(), "nl-project-")), none = { items: new Map() } as never;
  const made = (who: string, by: string, id: string) => (asPerson(who, () => newItemDir(root, none, id, { by, project: id })), readProjectMeta(join(root, "projects", id))!.provenance);
  expect(made("Mei", "claude-x", "bracket")).toMatchObject({ by: "claude-x", onBehalfOf: "Mei" });
  const own = made("Mei", "Mei", "lid") as { by?: string; onBehalfOf?: string };
  expect([own.by, own.onBehalfOf]).toEqual(["Mei", undefined]);
});
