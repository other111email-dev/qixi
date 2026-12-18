/** Knowledge dates in local time (batch 28 e2): Ben's note at 20:03 local on 2026-12-07 (California) read 2026-12-08. */
import { expect, it } from "vitest";
import { localDay, localMinute } from "./local-time.ts";

// core has no Node types (D0019); the test runs in Node, where TZ picks the zone.
const env = (globalThis as unknown as { process: { env: Record<string, string | undefined> } }).process.env;

it("shows a UTC time in the local day and minute", () => {
  const was = env.TZ;
  try {
    // Node reads TZ for each new Date when set at run time on Linux.
    env.TZ = "America/Los_Angeles";
    expect(localDay("2026-12-08T04:03:48.121Z")).toBe("2026-12-07");
    expect(localMinute("2026-12-08T04:03:48.121Z")).toBe("2026-12-07 20:03");
    env.TZ = "UTC";
    expect(localDay("2026-12-08T04:03:48.121Z")).toBe("2026-12-08");
  } finally {
    if (was === undefined) delete env.TZ;
    else env.TZ = was;
  }
  expect(localDay("2026-12-07")).toBe("2026-12-07");
  expect(localDay(undefined)).toBe("");
  expect(localDay("soon")).toBe("soon");
});
