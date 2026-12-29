import { expect, it } from "vitest";
import { unoToolsForTests } from "./uno-tools-for-tests.ts";

it("without the Uno's tools the tests are skipped, and fail where the tools are meant to be", async () => {
  const none = { ARDUINO_PACKAGES: "/nowhere/arduino" };
  expect(await unoToolsForTests(none)).toMatch(/isn't on this computer/);
  await expect(unoToolsForTests({ ...none, QIXI_NEEDS_UNO: "1" })).rejects.toThrow(/QIXI_NEEDS_UNO is set, but: The Arduino AVR core isn't on this computer/);
});
