/** An arm that can't be opened in the run's own thread (Q0066), such as one whose parts already stand inside each other. */
import { WITHOUT_ARM } from "@zhinu/core";
import { expect, it } from "vitest";
import { LiveWorker } from "./live-host.ts";
import type { LiveJob } from "./live-types.ts";

it("ends the start with its words, and with the ending that offers to play without the arm", async () => {
  const module = `data:text/javascript,${encodeURIComponent('export const openArms = async () => { throw new Error("Arm and Post already stand 2 mm inside each other"); };')}`;
  const w = new LiveWorker({ id: "t", program: "t", arms: { module, plan: {} } } as unknown as LiveJob);
  const no = await w.ask({ ask: "begin" }).then(() => "", (e: Error) => e.message);
  expect(no).toMatch(/Arm and Post already stand 2 mm inside each other\./);
  expect(no.endsWith(WITHOUT_ARM)).toBe(true);
}, 30_000);
