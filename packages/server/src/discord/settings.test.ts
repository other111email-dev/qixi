/** What a server's owner may have got wrong about Discord (Q0340): said plainly, never with the token in it. Off without a word. */
import { chmodSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vitest";
import { discordSettings } from "./settings.ts";
import { fromDiscord, shownName, split, toDiscord } from "./words.ts";

const file = join(mkdtempSync(join(tmpdir(), "discord-set-")), "token"), TOKEN = "made-up-token.for-the.settings-test", app = "100000000000000001";
const why = (env: Record<string, string>) => (discordSettings(env) as { wrong: string }).wrong;

it("off, right, and each way to be wrong", () => {
  expect(discordSettings({})).toBeUndefined();
  expect(why({ DISCORD_APP_ID: app })).toMatch(/^DISCORD_BOT_TOKEN_FILE is missing/);
  expect(why({ DISCORD_BOT_TOKEN_FILE: file, DISCORD_APP_ID: app })).toMatch(/^There is no file/);
  writeFileSync(file, `${TOKEN}\n`, { mode: 0o600 });
  expect(discordSettings({ DISCORD_BOT_TOKEN_FILE: file, DISCORD_APP_ID: app })).toEqual({ token: TOKEN, app });
  expect(why({ DISCORD_BOT_TOKEN_FILE: file })).toMatch(/^DISCORD_APP_ID is missing/);
  expect(why({ DISCORD_BOT_TOKEN_FILE: file, DISCORD_APP_ID: "my app" })).toMatch(/isn't an Application ID/);
  const pasted = why({ DISCORD_BOT_TOKEN_FILE: TOKEN, DISCORD_APP_ID: app });
  expect([/never the token itself/.test(pasted), pasted.includes(TOKEN)]).toEqual([true, false]);
  expect(why({ DISCORD_BOT_TOKEN_FILE: file, DISCORD_APP_ID: app, QIXI_DISCORD_STAND_IN: "http://evil.example:80" })).toMatch(/on this computer only/);
  if (process.platform !== "win32") {
    chmodSync(file, 0o644);
    expect(why({ DISCORD_BOT_TOKEN_FILE: file, DISCORD_APP_ID: app })).toMatch(/^Everybody on this machine can read/);
    chmodSync(file, 0o600);
  }
  writeFileSync(file, "two words\n");
  expect(why({ DISCORD_BOT_TOKEN_FILE: file, DISCORD_APP_ID: app })).toMatch(/isn't a bot's token/);
});

it("names and words as Discord takes them", () => {
  for (const [name, is] of [["Mei", "Mei"], ["everyone", "everyone (a person)"], ["Qixi", "Qixi (a person)"], ["@@", "Somebody"]] as const) expect(shownName(name)).toBe(is);
  for (const n of ["Discord fan", "CLYDE", "a```b", "x".repeat(200)]) {
    const s = shownName(n, "Claude Code");
    expect([/discord|clyde|```/i.test(s), s.length <= 80, s.endsWith("'s agent (AI, Claude Code)")]).toEqual([false, true, true]);
  }
  expect(toDiscord("#### Small\n| a | b |\n|---|---|\n| 1 | 2 |\nend")).toBe("**Small**\n```\n| a | b |\n|---|---|\n| 1 | 2 |\n```\nend");
  for (const t of ["a".repeat(5000), `${"wort ".repeat(900)}`, "\u{1F600}".repeat(1500)]) {
    const p = split(t);
    expect([p.every((x) => x.length <= 2000 && !/^[\udc00-\udfff]|[\ud800-\udbff]$/.test(x)), p.join("").replace(/ /g, "")]).toEqual([true, t.replace(/ /g, "")]);
  }
  const m = { id: "9", channel_id: "1", author: { id: "5", username: "kai" }, timestamp: "2026-01-01T00:00:00Z" };
  expect(fromDiscord({ ...m, content: "", sticker_items: [{ name: "wave" }] }, {}, "1", "7")).toBe("(sticker: wave)");
  expect(fromDiscord({ ...m, content: "yes", message_reference: { message_id: "8" }, referenced_message: { ...m, id: "8", content: "**really**\nreally?" } }, {}, "1", "7")).toBe("> kai: **really** really?\n\nyes");
});
