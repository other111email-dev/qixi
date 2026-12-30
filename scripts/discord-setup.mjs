#!/usr/bin/env node
/**
 * Discord on a Qixi server in one command (Q0340, docs/discord-setup.md): `sudo node /opt/qixi/current/scripts/discord-setup.mjs`.
 * It asks for the bot's token without showing it, asks Discord which app that is, turns on what the app needs, keeps the
 * token in a file that only Qixi reads, restarts Qixi, and says the address with which the app is added to a Discord server.
 * Making the app and its token has no API: that stays with a person in Discord's Developer Portal.
 * `off` as an argument takes the settings and the token away again.
 *
 * Tests: QIXI_DISCORD_TRY=<folder> has the files in Qixi's place (no root, no restart), QIXI_DISCORD_STAND_IN an address in Discord's.
 */
import { execFileSync } from "node:child_process";
import { chmodSync, chownSync, existsSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const TRY = process.env.QIXI_DISCORD_TRY, DIR = TRY || "/etc/qixi";
const API = (TRY && process.env.QIXI_DISCORD_STAND_IN) || "https://discord.com/api/v10";
const ENV = join(DIR, "server.env"), TOKEN = join(DIR, "discord-token");
/** View Channel, Read Message History, Manage Webhooks: as `inviteAddress` in packages/server/src/discord/bridge.ts. */
const PERMISSIONS = "536937472";
// Application flags (docs.discord.com, Application): the full intent of a checked app, and the limited ones, the only ones an app may set itself.
const CONTENT = 1 << 18, LIMITED = { presence: 1 << 13, members: 1 << 15, content: 1 << 19 };

const say = (s) => console.log(s);
const stop = (s) => { console.error(s); process.exit(1); };

/** One line, not shown while it is pasted. */
function secret(ask) {
  const inp = process.stdin;
  process.stdout.write(ask);
  return new Promise((ok) => {
    let got = "";
    if (inp.isTTY) inp.setRawMode(true);
    inp.setEncoding("utf8");
    const done = () => {
      if (inp.isTTY) inp.setRawMode(false);
      inp.pause();
      process.stdout.write("\n");
      ok(got.replace(/\x1b\[20[01]~/g, "").trim());
    };
    inp.on("end", done);
    inp.on("data", (d) => {
      for (const c of d) {
        if (c === "\u0003") { if (inp.isTTY) inp.setRawMode(false); stop("\nStopped. Nothing has changed."); }
        if (c === "\r" || c === "\n") { inp.removeAllListeners("data").removeAllListeners("end"); return done(); }
        got = c === "\u007f" || c === "\b" ? got.slice(0, -1) : got + c;
      }
    });
  });
}

async function discord(token, method, body) {
  let r;
  try {
    r = await fetch(`${API}/applications/@me`, {
      method, signal: AbortSignal.timeout(20_000), redirect: "error",
      headers: { Authorization: `Bot ${token}`, "User-Agent": "DiscordBot (https://qixi.app, 1)", ...(body ? { "Content-Type": "application/json" } : {}) },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
  } catch {
    stop("Discord didn't answer. Nothing has changed; try again in a minute.");
  }
  return { status: r.status, app: r.ok ? await r.json().catch(() => undefined) : undefined };
}

/** server.env with these lines in place of its Discord lines, in one step and with its owner and mode. */
function settings(lines) {
  const s = statSync(ENV), old = readFileSync(ENV, "utf8").split("\n").filter((l) => !/^DISCORD_/.test(l));
  while (old.length && old.at(-1) === "") old.pop();
  writeFileSync(`${ENV}.new`, [...old, ...lines, ""].join("\n"), { mode: s.mode & 0o777 });
  chmodSync(`${ENV}.new`, s.mode & 0o777);
  if (!TRY) chownSync(`${ENV}.new`, s.uid, s.gid);
  renameSync(`${ENV}.new`, ENV);
}
const restart = () => { if (!TRY) execFileSync("systemctl", ["restart", "qixi"], { stdio: "inherit" }); };

if (!TRY && process.getuid?.() !== 0) stop("This needs root: put sudo in front.");
if (!existsSync(ENV)) stop(`Qixi isn't installed here (${ENV} is missing).`);

if (process.argv[2] === "off") {
  settings([]);
  rmSync(TOKEN, { force: true });
  restart();
  say("Discord is off here, and the token is gone from this server. To make it worthless too, press Reset Token in Discord's Developer Portal.");
  process.exit(0);
}
if (process.argv[2]) stop("Usage: sudo node discord-setup.mjs [off]. The token is asked for, never given in the command.");

const token = await secret("Paste the bot's token (it isn't shown), then press Enter: ");
if (!/^[\w.-]{20,200}$/.test(token)) stop("That isn't a bot's token. In the Developer Portal: Bot, Reset Token, Copy. Nothing has changed.");
const { status, app } = await discord(token, "GET");
if (status === 401) stop("Discord doesn't know that token. Press Reset Token again and copy the new one. Nothing has changed.");
if (!app || !/^\d{15,20}$/.test(app.id ?? "")) stop(`Discord answered ${status}. Nothing has changed; try again in a minute.`);
say(`This is the app "${String(app.name).replace(/[^\p{L}\p{N}\p{P}\p{Zs}]/gu, "")}".`);

const flags = Number(app.flags) || 0;
let reads = Boolean(flags & (CONTENT | LIMITED.content));
if (!reads) {
  const r = await discord(token, "PATCH", { flags: (flags & (LIMITED.presence | LIMITED.members)) | LIMITED.content });
  reads = Boolean((Number(r.app?.flags) || 0) & (CONTENT | LIMITED.content));
}

writeFileSync(`${TOKEN}.new`, `${token}\n`, { mode: 0o400, flag: "w" });
if (!TRY) {
  const id = (f) => Number(execFileSync("id", [f, "qixi"], { encoding: "utf8" }));
  chownSync(`${TOKEN}.new`, id("-u"), id("-g"));
}
renameSync(`${TOKEN}.new`, TOKEN);
settings([`DISCORD_BOT_TOKEN_FILE=${TOKEN}`, `DISCORD_APP_ID=${app.id}`]);
restart();

say("The token is kept where only Qixi reads it, and Qixi has restarted.");
if (!reads) say("\nOne thing to do by hand: in the Developer Portal, Bot, turn on Message Content Intent and save. Discord didn't let this command do it.");
say(`\nNow add it to your Discord server: open this on your phone or computer, choose the server, press Authorize:\n\n  https://discord.com/oauth2/authorize?client_id=${app.id}&scope=bot%20applications.commands&permissions=${PERMISSIONS}\n`);
say("Then in Qixi: a shared room's ⋯, Link with Discord…, Make a code; and in the Discord channel: /qixi link with that code.");
if (app.bot_public) say("\nAnybody who has that address can add the app to a server of theirs. To keep it to yourself: Developer Portal, Installation, Install Link: None; then Bot, Public Bot: off.");
