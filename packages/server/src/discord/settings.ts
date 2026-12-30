/**
 * Whether Discord is set up here (Q0340): `DISCORD_BOT_TOKEN_FILE`, a file with the bot's token that only Qixi's user reads,
 * and `DISCORD_APP_ID`. Neither: Discord is off, and nothing of it runs. Wrong ones never stop Qixi; the server's owner reads
 * why in Settings. The token itself is never in a setting: server.env can be read by everybody on the machine, and the
 * programs Qixi starts get its environment.
 */
import { readFileSync, statSync } from "node:fs";
import { isAbsolute } from "node:path";

export interface DiscordSettings {
  token: string;
  app: string;
  /** Tests: another address in Discord's place, on this computer only. */
  base?: string;
}
type Env = Record<string, string | undefined>;
/** Not for the programs that Qixi starts, nor for a knowledge base's process behind a front: they have no use for where the token is. */
export const DISCORD_ENV = ["DISCORD_BOT_TOKEN_FILE", "DISCORD_APP_ID", "QIXI_DISCORD_STAND_IN"];

/** undefined: off. `wrong`: what is wrong with it, for the owner. */
export function discordSettings(env: Env = process.env): DiscordSettings | { wrong: string } | undefined {
  const file = env["DISCORD_BOT_TOKEN_FILE"]?.trim(), app = env["DISCORD_APP_ID"]?.trim(), base = env["QIXI_DISCORD_STAND_IN"]?.trim();
  if (!file && !app) return undefined;
  if (!file) return { wrong: "DISCORD_BOT_TOKEN_FILE is missing: it names the file with the bot's token (docs/discord-setup.md, step 4)" };
  if (!app) return { wrong: "DISCORD_APP_ID is missing: the Application ID from the Discord Developer Portal (docs/discord-setup.md, step 5)" };
  if (!/^\d{15,20}$/.test(app)) return { wrong: "DISCORD_APP_ID isn't an Application ID: it is a number of 17 to 20 digits" };
  // A token pasted into the settings themselves; it isn't said again here.
  if (!isAbsolute(file)) return { wrong: "DISCORD_BOT_TOKEN_FILE is the full path of a file, never the token itself. If you put the token there, make a new one in the Developer Portal (Bot, Reset Token): others on this machine could read it" };
  if (base && !/^http:\/\/(127\.0\.0\.1|localhost|\[::1\]):\d+$/.test(base)) return { wrong: "QIXI_DISCORD_STAND_IN is for tests, and an address on this computer only" };
  let token: string;
  try {
    if (process.platform !== "win32" && statSync(file).mode & 0o007) return { wrong: `Everybody on this machine can read ${file}. Close it (sudo chmod 400 ${file}), then restart Qixi` };
    token = readFileSync(file, "utf8").trim();
  } catch (e) {
    return { wrong: (e as NodeJS.ErrnoException).code === "ENOENT" ? `There is no file ${file} (docs/discord-setup.md, step 4)` : `Qixi can't read ${file}: it has to belong to the user Qixi runs as (docs/discord-setup.md, step 4)` };
  }
  if (!/^[\w.-]{20,200}$/.test(token)) return { wrong: `What is in ${file} isn't a bot's token: make a new one in the Developer Portal and put it there again (docs/discord-setup.md, step 4)` };
  return { token, app, ...(base ? { base } : {}) };
}
