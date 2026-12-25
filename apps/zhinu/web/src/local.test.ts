/** A cell kept on this device, with no Qixi server (D0051): settings are the browser's own, so nothing says they aren't saved (batch 47 item 7). */
import { notSaved, savingPrefs } from "@qixi/workbench";
import type { Project } from "@zhinu/core";
import { expect, it } from "vitest";
import { localSession } from "./local.ts";

const project = { schemaVersion: 30, name: "t", rootFile: "r.kicad_sch", warnings: [], provenance: {}, overlays: {}, walkthroughs: {}, knowledge: {}, groups: {}, proposals: {}, comments: {}, sketches: {}, sheets: {} } as unknown as Project;

it("a setting changed without a server isn't said to be lost", async () => {
  const c = localSession("t", project, new Map(), { kind: "human", id: "Guest" }, [], false);
  await savingPrefs({ keymap: {} }, c.call("prefs.set", { prefs: { keymap: {} } }));
  expect(notSaved()).toBeUndefined();
});
