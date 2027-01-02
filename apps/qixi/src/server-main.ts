/**
 * The Qixi server program (Zhinü D0251), started by main.ts (node-start.ts: compile cache, pre-built bundle, Q0053).
 * QIXI_PORT (default 5173), ZHINU_KB (default Zhinü's workspace, D0040), QIXI_NO_PAGES=1 for the session only,
 * QIXI_PAGES=built for both apps' built pages (`dist/`, as the installed Qixi) instead of Vite's dev servers
 * (scripts/qixi-server.sh sets it unless QIXI_DEV=1, batch 41 d1), QIXI_DIST_ZHINU / QIXI_DIST_NIULANG other build folders.
 *
 * QIXI_SIGN_IN=1: everyone signs in, this computer's browser too (Q0058). The first owner's link is printed; the MCP
 * bridge finds its token in `server.json`, which is written while the server runs, as the installed Qixi does.
 *
 * QIXI_SERVER=1: a server others reach through a proxy (Q0059, docs/server.md): sign-in, built pages, only its public
 * name (QIXI_PUBLIC_URL), limits per person. Wrong settings end it with exit code 78 before it listens.
 *
 * QIXI_SEVERAL_KBS=1, only with QIXI_SERVER=1: a front process and one process like this for each knowledge base (Q0112,
 * front/front-main.ts). Without it nothing of that is loaded.
 *
 * Listen first (qixi-listen.ts): the port answers before the server's code is loaded; requests wait until it's ready.
 */
import { accessSync, constants } from "node:fs";
import { join, resolve } from "node:path";
import { serverMode, type ServerMode } from "@zhinu/server/server-mode";
import { KB_ID_ENV, severalKbs } from "@zhinu/server/several";
import { listenEarly } from "./qixi-listen.ts";

function writable(dir: string): boolean {
  try {
    accessSync(dir, constants.W_OK);
    return true;
  } catch {
    return false;
  }
}

// Started by systemd as a Linux user of its own (Q0144): its unit names the knowledge base, and the folder where it meets the front.
const sockets = process.env["QIXI_KB_SOCKETS"];
if (sockets) (await import("./front/unit-env.ts")).unitEnv(process.env);

let server: ServerMode | undefined;
try {
  server = serverMode(process.env, { program: resolve(import.meta.dirname, "../../..") });
} catch (e) {
  console.error((e as Error).message);
  process.exit(78); // sysexits' EX_CONFIG: starting again won't help (the service unit doesn't)
}
const isBehind = process.env["QIXI_BEHIND_FRONT"] === "1";
if (server?.operator && !server.operator.contact && !isBehind) console.log(`Qixi: ${(await import("@zhinu/server/operator")).NO_CONTACT}`);
if (severalKbs() && !isBehind) {
  try {
    if (process.env["QIXI_SEVERAL_KBS"] !== "1") throw new Error(`QIXI_SEVERAL_KBS is 1 or not set, not "${process.env["QIXI_SEVERAL_KBS"]}"`);
    if (!server) throw new Error("Several knowledge bases are for a server that people sign in to: QIXI_SEVERAL_KBS=1 needs QIXI_SERVER=1");
    const { severalSettings } = await import("./front/front-main.ts");
    severalSettings(process.env);
  } catch (e) {
    console.error(`Qixi can't start with several knowledge bases: ${(e as Error).message}`);
    process.exit(78);
  }
  await (await import("./front/front-main.ts")).runFront(server);
  await new Promise(() => undefined); // until it is stopped
}
// One of several, started by such a front.
const behind = isBehind && server ? await (await import("./front/behind.ts")).behindFront() : undefined;
if (sockets && behind?.begin.empty) {
  // Nobody is left in it (Q0400): it is never opened again.
  (await import("./front/leaving.ts")).emptyOwn(process.env);
  process.exit(0);
}
const signIn = !!server || process.env["QIXI_SIGN_IN"] === "1";
if (behind?.begin.freeMb) process.env["QIXI_LIMIT_FREE_MB"] ??= behind.begin.freeMb;
const http = sockets && behind ? join(sockets, "http") : undefined;
const listening = (socket?: string) => listenEarly({ ...(socket ? { socket } : {}), port: Number(process.env["QIXI_PORT"] ?? 5173), ...(signIn ? { quiet: true } : {}), ...(server ? { only: server.host } : {}) });
let early: Awaited<ReturnType<typeof listening>>;
if (http) await (await import("./front/behind.ts")).socketAt(http, async (path) => (early = await listening(path)));
else early = await listening();
const { NIULANG_BASE, startQixiServer } = await import("./qixi-server.ts");
const pages = process.env["QIXI_NO_PAGES"] === "1" ? false : server || process.env["QIXI_PAGES"] === "built" ? "built" : true;
// QIXI_DIST_ZHINU / QIXI_DIST_NIULANG: other build folders (scripts/qixi-server.sh's tests use a stand-in dist).
const dist = { ...(process.env["QIXI_DIST_ZHINU"] ? { zhinu: process.env["QIXI_DIST_ZHINU"] } : {}), ...(process.env["QIXI_DIST_NIULANG"] ? { niulang: process.env["QIXI_DIST_NIULANG"] } : {}) };
// As the installed Qixi: a server's new knowledge base has Niulang, Layout and Lab, until an owner turns them off (Q0083, Q0098).
if (server) {
  const { INSTALLED_FEATURES, setInstalledDefaultFeatures } = await import("@zhinu/server");
  setInstalledDefaultFeatures(INSTALLED_FEATURES);
}
if (behind && behind.begin.id !== "shared") {
  // Its format may change now, long after the update's backup (Q0119).
  const { keepBeforeFormat } = await import("@zhinu/server/before-format");
  await keepBeforeFormat(process.env["ZHINU_KB"]!, process.env["ZHINU_CONFIG_DIR"]!).then((f) => f && console.log(`Qixi: ${behind.begin.id} is brought to a new format; as it was: ${f}`), async (e: Error) => {
    await behind.failed("code" in e ? "It couldn't be copied before its format changes. Whoever runs this server finds why in Qixi's log" : e.message);
    console.error(`Qixi: ${behind.begin.id} wasn't opened: ${e.message}`);
    process.exit(1);
  });
}
const s = await startQixiServer({ pages, early: early!, dist, signIn, ...(server ? { server } : {}), ...(behind ? { host: { gate: await behind.gate(server!), notices: behind.notices } } : {}) }).catch(async (e: Error) => {
  // A knowledge base newer than this Qixi (Q0111), or one whose format can't be told. A server ends: starting again won't help until it is updated. On a
  // person's own computer it stays, so the browser shows why instead of finding nobody there.
  const { NewerKbError, UnreadableKbError } = await import("@zhinu/server");
  if (!(e instanceof NewerKbError || e instanceof UnreadableKbError)) throw e;
  await behind?.failed(e.message);
  console.error(`${e.message} (${e.folder})`);
  if (server) process.exit(78);
  return undefined;
});
if (!s) {
  await new Promise(() => undefined); // until it is stopped
  process.exit();
}
if (behind) {
  s.session.discordBridge = behind.discord;
  behind.rooms(s.session.discordRooms());
} else {
  // Rooms linked with Discord (Q0340): only where somebody set it up is any of it loaded.
  const { DISCORD_ENV } = await import("@zhinu/server/discord-settings");
  if (DISCORD_ENV.some((k) => process.env[k])) {
    const { startDiscord } = await import("@zhinu/server/discord");
    const d = startDiscord({ dir: s.session.settingsDir, origin: server?.origin ?? `http://localhost:${s.port}`, several: false });
    for (const k of DISCORD_ENV) delete process.env[k];
    s.session.discordBridge = d.attach("shared", s.session.discordRooms()).side;
  }
}
behind?.serves(s.port, () => s.session.working(), s.session.carrier(), (who) => s.session.leaveForGood(who), (now) => s.session.eraseTrash(now));
const base = `http://localhost:${s.port}`;
console.log(`Qixi server on ${base}: Zhinü at ${base}/, Niulang at ${base}${NIULANG_BASE}, the session at ws://localhost:${s.port}/rpc, over ${s.workspace} (pages: ${s.pages === "built" ? "built, dist/" : s.pages === "dev" ? "Vite dev mode" : "none"})`);
if (signIn) {
  const { removeServerFile, writeServerFile } = await import("./server-file.ts");
  const gate = s.session.gate!;
  // On a socket no program finds it by a port: what an agent wants of it, it asks the server's address for.
  if (!http) writeServerFile({ port: s.port, pid: process.pid, workspace: s.workspace, token: gate.programToken });
  process.once("exit", () => removeServerFile());
  // Nobody can sign in yet: the first link, for whoever can read this terminal.
  // On a server the output is the system's log, so no link goes in it: its owner makes one there.
  if (server) {
    const l = server.limits, mib = (n: number | undefined) => (n === undefined ? undefined : `${n / 1024 / 1024} MB`);
    console.log(`Server for ${server.origin}. Per person (owners aside): ${l.simulations} simulation(s) at once, ${mib(l.uploadBytes)} at a time, ${l.connections} connections, ${mib(l.dayBytes) ?? "no limit"} written a day; ${mib(l.freeBytes) ?? "room for a backup"} stays free on the disk.`);
    if (writable(resolve(import.meta.dirname, "../../.."))) console.warn("The program folder can be changed by the account Qixi runs as: a server's should be read-only to it.");
    if (!behind && !gate.store.hasOwnerDevice()) console.log("No owner is signed in yet. On the server: sudo qixi-server invite <your name> --as owner");
  } else if (!gate.store.hasOwnerDevice()) {
    const { gitUserName } = await import("@zhinu/server");
    const i = gate.store.invite({ person: (await gitUserName()) || "Owner", level: "owner", by: "this server" });
    console.log(`Sign-in is on. Open this once, in the browser to sign in as ${i.person} (owner): ${base}/sign-in#${i.code}`);
  }
}
