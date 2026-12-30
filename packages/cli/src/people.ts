/**
 * `zhinu people …` (Qixi Q0058): who may connect to this account's Qixi. It works on the same `access.json` the server
 * reads at every sign-in, so a change counts at once, and it is the way in for the first owner of a server without a
 * screen. Whoever can run this as the account that runs Qixi could read its files anyway.
 */
import { createInterface } from "node:readline/promises";
import { Writable } from "node:stream";
import { type AccessLevel, SERVICE_NAME } from "@zhinu/core";
import { AccessStore, ANYONE_HOURS, ANYONE_MOST, ANYONE_NOT_HERE } from "@zhinu/server/access";
import { forgetPerson } from "@zhinu/server/forget";
import { isService, returnAddress, ServiceSettings } from "@zhinu/server/sign-in-with";
import { peopleUsage } from "./usage.ts";

const LEVELS: AccessLevel[] = ["owner", "editor", "viewer"];
const level = (v: string | undefined): AccessLevel => {
  if (!LEVELS.includes(v as AccessLevel)) throw new Error(`A person is owner, editor or viewer, not "${v ?? ""}"`);
  return v as AccessLevel;
};

export async function runPeople(args: string[], values: { as?: string; url?: string; json?: boolean; yes?: boolean; "at-most"?: string }, who: () => string): Promise<number> {
  const store = new AccessStore();
  const [sub, ...rest] = args;
  if (!sub || sub === "list") {
    const l = store.list(), accounts = store.accounts(), asks = store.asking() ? store.asksWaiting() : [];
    if (values.json) return console.log(JSON.stringify({ ...l, ...(accounts.length ? { accounts } : {}), ...(asks.length ? { asks } : {}) }, null, 2)), 0;
    if (!l.people.length) console.log("Nobody is here yet. Make a link: zhinu people invite <name>");
    for (const p of l.people) {
      console.log(`${p.name}  ${p.guest ? "not in the shared knowledge base, only in others" : p.level}`);
      for (const d of l.devices.filter((x) => x.person === p.name)) console.log(`  device ${d.id}  ${d.label}, since ${d.at.slice(0, 10)}, until ${d.expires.slice(0, 10)}${d.idle ? `, idle since ${d.lastSeen.slice(0, 10)}: signs nobody in` : ""}`);
      for (const a of accounts.filter((x) => x.person === p.name)) console.log(`  account ${a.id}  ${SERVICE_NAME[a.service]}${a.name ? ` (${a.name})` : ""}, since ${a.at.slice(0, 10)}`);
      for (const i of l.invites.filter((x) => x.person === p.name)) console.log(`  link   ${i.id}  unused, until ${i.expires.slice(0, 16).replace("T", " ")} UTC`);
    }
    if (asks.length) console.log(`${asks.length} ${asks.length === 1 ? "asks" : "ask"} to join: zhinu people asking`);
    return 0;
  }
  if (sub === "invite" && rest.length) {
    const base = values.url ? new URL(values.url).origin : undefined;
    const i = store.invite({ person: rest.join(" "), level: level(values.as ?? "editor"), by: who() });
    console.log(`${base ?? "<Qixi's address>"}/sign-in#${i.code}`);
    console.log(`For ${i.person} (${i.level}), once, until ${i.expires.slice(0, 16).replace("T", " ")} UTC. Send it to them alone.`);
    return 0;
  }
  if (sub === "remove" && rest[0]) {
    if (!store.removeDevice(rest[0])) throw new Error("No device with that id is signed in");
    return console.log("Signed out. An open connection closes within half a minute."), 0;
  }
  if (sub === "remove-person" && rest.length) {
    const name = rest.join(" ");
    if (store.lastOwner(name) && !values.yes) throw new Error(`${name} is the only owner here. Without one nobody can invite people, change what they may do or open them an AI, until you make a new owner's link in this terminal. Nothing was changed. To remove them all the same, add --yes`);
    if (!store.removePerson(name)) throw new Error(`Nobody called ${name} is here`);
    forgetPerson(name); // a running server drops them from its memory too, when it sees that they are gone
    return console.log("Removed, with their devices, links, server AI, last cells and folders in Files. Their designs and chats stay."), 0;
  }
  if (sub === "sign-out" && rest.length) {
    const name = rest.join(" ");
    if (!store.signOutPerson(name)) throw new Error(`Nobody called ${name} is here`);
    return console.log(`${name} is signed out everywhere: browsers, programs, unused links and accounts. Open connections close within half a minute. They come back with a new link.`), 0;
  }
  if (sub === "take-over" && rest.length) {
    console.log(`Every chat under the name ${store.takeOver(rest.join(" "))} opens for them now, whoever of that name wrote it.`);
    return 0;
  }
  if (sub === "unlink" && rest[0]) {
    if (!store.unlinkAccount(rest[0])) throw new Error("No account with that id is used here");
    return console.log("That account signs nobody in any more. The browsers it signed in are signed out; an open connection closes within half a minute."), 0;
  }
  if (sub === "sign-in-with" && (!rest.length || (isService(rest[0]) && (rest.length === 1 || (rest.length === 2 && rest[1] === "off"))))) return signInWith(rest, values.url ?? process.env["QIXI_PUBLIC_URL"]);
  if (sub === "asking" && (!rest.length || (rest.length === 1 && /^(on|off)$/.test(rest[0]!)))) {
    if (rest[0]) {
      store.setAsking(rest[0] === "on");
      const still = store.anyone() ? "\nBut ANYONE can still come in without a yes: that is turned on by itself. End it: zhinu people let-anyone-in off" : "";
      return console.log(rest[0] === "off" ? `Nobody can ask to join now, and the requests that waited have ended.${still}` : `People can ask to join now, from the sign-in page.${new ServiceSettings().on().length ? "" : " They need an account for it: set up Google or GitHub first (sign-in-with)."}`), 0;
    }
    const waiting = store.asksWaiting(), anyone = store.anyone(), day = (at: string) => at.slice(0, 16).replace("T", " ");
    if (values.json) return console.log(JSON.stringify({ on: store.asking(), ...(anyone ? { anyone } : {}), waiting, refused: store.asksRefused() }, null, 2)), 0;
    if (anyone) console.log(`ANYONE can come in without a yes, as ${anyone.level}, until ${day(anyone.until)} UTC: ${anyone.came} of at most ${anyone.most} came in. End it: zhinu people let-anyone-in off`);
    console.log(`Asking to join is ${store.asking() ? "on" : "off"}. ${waiting.length ? "Waiting:" : "Nobody waits."}`);
    for (const a of waiting) {
      console.log(`  ${a.id}  ${SERVICE_NAME[a.service]} account ${a.name}, since ${day(a.at)} UTC`);
      if (a.was) console.log(`    This account was ${a.was.person}'s here until ${day(a.was.at)} UTC.`);
      if (a.like) console.log(`    It is called like ${a.like}, who is here already. That doesn't mean it is ${a.like}.`);
    }
    if (waiting.length) console.log("Anybody can choose any handle. Yes: zhinu people let-in <id> <their name here> --as viewer|editor. No: zhinu people refuse <id>");
    for (const a of store.asksRefused()) console.log(`  refused: ${SERVICE_NAME[a.service]} account ${a.name}, ${day(a.at)} UTC, by ${a.by}`);
    return 0;
  }
  if (sub === "let-anyone-in") return letAnyoneIn(store, rest, values, who);
  if (sub === "let-in" && rest.length > 1) {
    const to = level(values.as ?? "viewer"), p = store.letIn({ id: rest[0]!, person: rest.slice(1).join(" "), level: to, by: who() });
    return console.log(`${p.name} is here now (${p.level}) and signs in with that account. They need no link.`), 0;
  }
  if (sub === "refuse" && rest[0]) {
    store.refuseAsk(rest[0], who());
    return console.log("Refused: that account can't ask again. A link still works for them."), 0;
  }
  if (sub === "cancel" && rest[0]) {
    if (!store.cancelInvite(rest[0])) throw new Error("No unused link with that id");
    return console.log("Link cancelled"), 0;
  }
  if (sub === "set" && rest.length > 1) {
    const name = rest.slice(0, -1).join(" ");
    store.setLevel(name, level(rest.at(-1)));
    return console.log(`${name} is ${rest.at(-1)} now`), 0;
  }
  console.error(`usage:\n${peopleUsage}`);
  return 1;
}

/** For a throwaway server (Q0110, point 11): only here, and only after a typed yes. */
async function letAnyoneIn(store: AccessStore, rest: string[], values: { yes?: boolean; "at-most"?: string }, who: () => string): Promise<number> {
  if (rest.length === 1 && rest[0] === "off") return console.log(store.stopAnyone() ? "Ended: nobody new comes in without a yes or a link. Who is in stays; see: zhinu people list" : "It wasn't on. Nothing was changed."), 0;
  if (store.several) throw new Error(ANYONE_NOT_HERE);
  const how = "zhinu people let-anyone-in viewer|editor --at-most <number>";
  if (rest.length !== 1) throw new Error(`Say what strangers may do, viewer or editor, or off: ${how}`);
  const to = rest[0]!;
  if (to === "owner") throw new Error("Strangers never come in as owner: an owner has a terminal on this machine. Say viewer or editor");
  if (to !== "viewer" && to !== "editor") throw new Error(`Strangers come in as viewer or editor, not "${to}": ${how}`);
  const most = values["at-most"];
  if (most === undefined) throw new Error(`Say how many may come in at most: ${how}`);
  if (!/^\d{1,3}$/.test(most) || +most < 1 || +most > ANYONE_MOST) throw new Error(`--at-most is a number from 1 to ${ANYONE_MOST}`);
  const on = new ServiceSettings().on().map((s) => SERVICE_NAME[s]);
  if (!on.length) throw new Error("Nobody can sign in with an account here yet. Set up GitHub or Google first: zhinu people sign-in-with");
  store.ownerFirst();
  console.log(`This lets strangers in. Anybody on the internet with a ${on.join(" or ")} account can come in without your yes, and see EVERYTHING in this knowledge base.${to === "editor" ? " As editors they can also change it and run simulations on this machine." : ""}\nOnly for a server with nothing private on it.\nIt ends after ${ANYONE_HOURS} hours, or when ${+most} came in. Who is in stays until you remove them.`);
  if (!values.yes) {
    const ask = createInterface({ input: process.stdin, output: process.stdout });
    if (process.stdin.isTTY) process.stdout.write("Type yes to turn it on: ");
    const said = String((await ask[Symbol.asyncIterator]().next()).value ?? "").trim().toLowerCase();
    ask.close();
    if (said !== "yes") return console.log("Nothing was changed."), 1;
  }
  const a = store.letAnyoneIn({ level: to, most: +most, by: who() });
  return console.log(`On, until ${a.until.slice(0, 16).replace("T", " ")} UTC. End it sooner: zhinu people let-anyone-in off, or in Settings, Server.`), 0;
}

const MAKE_APP = {
  google: "At console.cloud.google.com, in a project of yours: Google Auth Platform, Clients, Create client, type Web application.",
  github: "At github.com/settings/developers: OAuth Apps, New OAuth App. The homepage is this Qixi's address; leave Device Flow off.",
};
/** The owner's app at Google or GitHub: its id and secret, asked for here and never on a command line, which others can read. */
async function signInWith([service, off]: string[], url: string | undefined): Promise<number> {
  const settings = new ServiceSettings(), origin = url ? new URL(url).origin : "https://<this server's name>";
  if (!isService(service)) {
    const on = settings.on();
    for (const s of ["google", "github"] as const) console.log(`${SERVICE_NAME[s]}: ${on.includes(s) ? "on" : "off"}. Its return address: ${returnAddress(origin, s)}`);
    return 0;
  }
  const name = SERVICE_NAME[service];
  if (off) {
    if (!settings.app(service)) throw new Error(`Signing in with ${name} is off already`);
    settings.set(service, undefined);
    return console.log(`Signing in with ${name} is off, and its id and secret are gone from here. Browsers that are signed in stay so; links work.`), 0;
  }
  console.log(`${MAKE_APP[service]}\nThe return address to enter there: ${returnAddress(origin, service)}\nIt then shows a client ID and a client secret. Leave that page open and paste them here.`);
  const tty = !!process.stdin.isTTY;
  let quiet = false;
  const out = new Writable({ write: (c, _e, done) => (quiet || process.stdout.write(c), done()) });
  const ask = createInterface({ input: process.stdin, output: out, terminal: tty, historySize: 0 });
  // Both lines may be there at once when they come from a file, so they are read as they come.
  const lines = ask[Symbol.asyncIterator]();
  ask.once("SIGINT", () => process.exit(130));
  // From the first line's own event on: both may be pasted at once, and then the secret comes before anybody awaits it.
  ask.once("line", () => (quiet = true));
  const line = async (what: string) => {
    if (tty) process.stdout.write(what);
    return String((await lines.next()).value ?? "").trim();
  };
  const id = await line("Client ID: ");
  const secret = await line("Client secret (not shown): ");
  ask.close();
  if (tty) process.stdout.write("\n");
  settings.set(service, { id, secret });
  console.log(`Signing in with ${name} is on, from now. Try it: open a new link for yourself and choose ${name} there.`);
  return 0;
}
