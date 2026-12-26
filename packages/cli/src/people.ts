/**
 * `zhinu people …` (Qixi Q0058): who may connect to this account's Qixi. It works on the same `access.json` the server
 * reads at every sign-in, so a change counts at once, and it is the way in for the first owner of a server without a
 * screen. Whoever can run this as the account that runs Qixi could read its files anyway.
 */
import type { AccessLevel } from "@zhinu/core";
import { AccessStore } from "@zhinu/server/access";
import { forgetPerson } from "@zhinu/server/forget";
import { peopleUsage } from "./usage.ts";

const LEVELS: AccessLevel[] = ["owner", "editor", "viewer"];
const level = (v: string | undefined): AccessLevel => {
  if (!LEVELS.includes(v as AccessLevel)) throw new Error(`A person is owner, editor or viewer, not "${v ?? ""}"`);
  return v as AccessLevel;
};

export async function runPeople(args: string[], values: { as?: string; url?: string; json?: boolean; yes?: boolean }, who: () => string): Promise<number> {
  const store = new AccessStore();
  const [sub, ...rest] = args;
  if (!sub || sub === "list") {
    const l = store.list();
    if (values.json) return console.log(JSON.stringify(l, null, 2)), 0;
    if (!l.people.length) console.log("Nobody is here yet. Make a link: zhinu people invite <name>");
    for (const p of l.people) {
      console.log(`${p.name}  ${p.level}`);
      for (const d of l.devices.filter((x) => x.person === p.name)) console.log(`  device ${d.id}  ${d.label}, since ${d.at.slice(0, 10)}, until ${d.expires.slice(0, 10)}`);
      for (const i of l.invites.filter((x) => x.person === p.name)) console.log(`  link   ${i.id}  unused, until ${i.expires.slice(0, 16).replace("T", " ")} UTC`);
    }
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
  if (sub === "take-over" && rest.length) {
    console.log(`Every chat under the name ${store.takeOver(rest.join(" "))} opens for them now, whoever of that name wrote it.`);
    return 0;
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
