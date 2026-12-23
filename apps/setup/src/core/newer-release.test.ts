/**
 * "Is there a newer Qixi?" in Setup (batch 43 a3): its copy of the shared code is the same file, and the answer fits
 * what is installed and what this Setup carries. No network: GitHub's answer is made up here.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { fakeHome, fakeHooks, fakePayload, fakeRunner, SIMULATES_POSIX } from "./fixture.test-helpers.ts";
import { install, type Payload, readPayload } from "./install.ts";
import type { FetchLike } from "./newer-release.ts";
import { newerQixi, type SetupContext } from "./state.ts";

const REPO = "https://github.com/someone/qixi";
const github = (...tags: string[]): FetchLike => async () => new Response(JSON.stringify(tags.map((tag_name) => ({ tag_name, draft: false, prerelease: false }))));
const carry = (v: string) => readPayload(fakePayload(v)) as Payload;
const context = (carried?: Payload): SetupContext => ({ e: fakeHome(), run: fakeRunner().run, setupVersion: "0.1.0", ...(carried ? { carried } : {}), setupEntry: { command: "x", args: [] }, links: { repo: REPO, releases: `${REPO}/releases` } });

describe("Is there a newer Qixi? (Setup)", () => {
  it("newer-release.ts is packages/core's, byte for byte (copy it over when it changes)", () => {
    expect(readFileSync(join(import.meta.dirname, "newer-release.ts"), "utf8")).toBe(readFileSync(join(import.meta.dirname, "../../../../packages/core/src/newer-release.ts"), "utf8"));
  });

  it("with nothing installed, compares with the Qixi it carries", async () => {
    const r = await newerQixi(context(carry("0.2.0")), github("v0.3.0", "v0.2.0"));
    expect(r).toMatchObject({ state: "newer", current: "0.2.0", newest: "0.3.0", page: `${REPO}/releases/tag/v0.3.0` });
    expect((await newerQixi(context(), github("v0.3.0"))).message).toBe("The newest release is Qixi 0.3.0. No Qixi is installed here to compare it with.");
  });

  it.skipIf(SIMULATES_POSIX)("compares with the installed Qixi, and says when this Setup already carries the newer one", async () => {
    const ctx = context(carry("0.3.0"));
    expect((await install(ctx.e, carry("0.2.0"), {}, fakeHooks())).ok).toBe(true);
    const r = await newerQixi(ctx, github("v0.3.0"));
    expect(r.state).toBe("newer");
    expect(r.message).toBe("There is a newer Qixi, 0.3.0, and this Setup carries it: use the button above. The installed one is 0.2.0.");
    expect((await newerQixi(ctx, github("v0.4.0"))).message).toContain("There is a newer Qixi: 0.4.0. This one is 0.2.0.");
    expect((await newerQixi(ctx, github("v0.2.0"))).state).toBe("current");
  });

  it("offline and a Setup without a repository link are said plainly", async () => {
    expect((await newerQixi(context(carry("0.2.0")), async () => { throw new Error("net::ERR_INTERNET_DISCONNECTED"); })).state).toBe("offline");
    expect((await newerQixi({ ...context(), links: { repo: null, releases: null } }, github("v1.0.0"))).message).toBe("This copy doesn't say where Qixi's releases are.");
  });
});
