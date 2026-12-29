/**
 * The Uno's tools for the tests that build with them. Where there are none those tests are skipped, unless QIXI_NEEDS_UNO
 * says that they are meant to be there (linux-tests.yml): then their file fails, so that nobody takes a skip for a pass.
 */
import { findToolchain, type Toolchain } from "./build.ts";
import { librariesIn, libraryPlaces, libraryWith } from "./libraries.ts";

export async function unoToolsForTests(env: NodeJS.ProcessEnv = process.env): Promise<Toolchain | string> {
  const tools = await findToolchain(env);
  if (!env["QIXI_NEEDS_UNO"]) return tools;
  if (typeof tools === "string") throw new Error(`QIXI_NEEDS_UNO is set, but: ${tools}`);
  if (libraryWith(librariesIn(libraryPlaces(tools, env)), "Servo.h").library?.name !== "Servo") throw new Error("QIXI_NEEDS_UNO is set, but Arduino's Servo library isn't here");
  return tools;
}
