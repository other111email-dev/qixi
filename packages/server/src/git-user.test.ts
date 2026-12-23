/** Batch 41 z1: the person's git name is kept, never read with a blocking git on every request or hello. */
import { afterEach, beforeEach, expect, it } from "vitest";
import { forgetGitUserName, gitUserName, gitUserNameNow } from "./git-user.ts";

// git's command-line config from the environment wins over every config file (the repository's and the person's own).
const KEYS = ["GIT_CONFIG_COUNT", "GIT_CONFIG_KEY_0", "GIT_CONFIG_VALUE_0"] as const;
const saved = Object.fromEntries(KEYS.map((k) => [k, process.env[k]]));
const setName = (name: string) => Object.assign(process.env, { GIT_CONFIG_COUNT: "1", GIT_CONFIG_KEY_0: "user.name", GIT_CONFIG_VALUE_0: name });

beforeEach(() => {
  setName("Test Person");
  forgetGitUserName();
});
afterEach(() => {
  for (const k of KEYS) {
    if (saved[k] === undefined) delete process.env[k];
    else process.env[k] = saved[k];
  }
  forgetGitUserName();
});

it("reads git's user.name, keeps it, and sees a change from a later use", async () => {
  expect(await gitUserName()).toBe("Test Person");
  setName("Renamed");
  // Kept: answered at once with what was read; the background ask brings the new name.
  expect(await gitUserName()).toBe("Test Person");
  await new Promise<void>((ok) => {
    const t = setInterval(() => void gitUserName().then((n) => n === "Renamed" && (clearInterval(t), ok())), 20);
  });
  expect(gitUserNameNow()).toBe("Renamed");
});

it("the synchronous read gives the same name, and an empty one without a name", async () => {
  expect(gitUserNameNow()).toBe("Test Person");
  forgetGitUserName();
  setName("");
  expect(gitUserNameNow()).toBe("");
  forgetGitUserName();
  expect(await gitUserName()).toBe("");
});
