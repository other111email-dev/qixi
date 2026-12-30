/**
 * The session's `access.*` methods (Q0058): the owner's people, links and devices; everyone's own "who am I" and sign
 * out. People only: an agent, whoever it works for, never lets anyone in, removes anyone or changes what they may do.
 */
import { type AccessMe, type AccessMethods, AccessRefusal, accessRefusal, type Actor, qrSvg, SERVICE_NAME } from "@zhinu/core";
import type { Access, Gate, Standing } from "./gate.ts";
import { hasBackups } from "../backups/folder.ts";
import { PICTURE_PATH } from "./pictures.ts";
import { samePerson } from "./store.ts";

export interface AccessCaller {
  actor: Actor;
  access?: Access;
}

type Handlers = { [M in keyof AccessMethods]: (params: AccessMethods[M]["params"], c: AccessCaller) => AccessMethods[M]["result"] };

export interface AccessHandlerHost {
  gate(): Gate | undefined;
  standing(c: AccessCaller): Standing | undefined;
  /** The devices with a connection open now. */
  connected(): Set<string>;
}

const NO_LAN = "Only this computer reaches this Qixi now. For phones and computers on the same Wi-Fi, start it with ZHINU_LAN=1 (e.g. ZHINU_LAN=1 pnpm --filter @zhinu/web dev), then make the link.";

export function accessMe(c: AccessCaller, standing: Standing | undefined, gate: Gate | undefined): AccessMe {
  const id = c.actor.kind === "human" ? gate?.store.personId(c.actor.id) : undefined;
  return {
    ...(id !== undefined ? { id } : {}),
    person: c.actor.kind === "human" ? c.actor.id : (c.actor.onBehalfOf ?? c.actor.id),
    level: standing?.level ?? "viewer", via: c.access?.via ?? "open", signIn: !!gate?.signIn, ...(c.access?.device ? { device: c.access.device } : {}),
    ...(standing?.keeps ? { keeps: true as const } : {}),
    ...(hasBackups(!!gate?.signIn) ? { backups: true } : {}),
    ...(standing?.level === "owner" && gate?.waiting() ? { asking: gate.waiting() } : {}),
  };
}

/** What somebody should know before they sign a new browser out in which they added an account (Q0290); `stuck`: then they don't. */
function beforeLeaving(g: Gate, device: string): { text: string; stuck: boolean } | undefined {
  const l = g.store.leaving(device);
  if (!l) return undefined;
  const names = l.services.map((s) => SERVICE_NAME[s]).join(" and "), ends = `This browser is new, and ${names} was added in it. Signing out here ends that too, so you couldn't sign in with ${names} any more.`;
  return l.stuck
    ? { stuck: true, text: `${ends} You are the only server admin, and nobody could let you in again. First say in an earlier browser of yours that this one is you. If you have none, sign the earlier ones out on the Server page, then sign in with ${names} once more in this browser` }
    : { stuck: false, text: `${ends} You would need a new link from the server admin. If you first say in an earlier browser of yours that this one is you, ${names} stays.` };
}

export function accessHandlers(host: AccessHandlerHost): Handlers {
  const gate = (c: AccessCaller): Gate => {
    if (c.actor.kind !== "human") throw new Error("Who may connect is for a person to decide, in Settings, under Server or People and devices");
    const g = host.gate();
    if (!g) throw new Error("This session has no sign-in of its own");
    return g;
  };
  return {
    "access.me": (_p, c) => {
      const me = accessMe(c, host.standing(c), host.gate()), services = host.gate()?.services() ?? [];
      if (c.actor.kind !== "human" || me.via !== "device") return me;
      const store = host.gate()!.store, devices = store.own(me.device!), accounts = host.gate()!.accounts().filter((a) => samePerson(a.person, me.person)), picture = me.id === undefined ? undefined : store.picture(me.id);
      return { ...me, ...(services.length ? { services } : {}), ...(accounts.length ? { accounts } : {}), ...(devices.length ? { devices } : {}), ...(picture ? { picture: `${PICTURE_PATH}${me.id}?${picture.tag}` } : {}) };
    },
    "access.signOutOwn": ({ id }, c) => {
      gate(c).store.removeOwn(c.access?.device ?? "", String(id));
      return null;
    },
    "access.accountMine": ({ id }, c) => {
      gate(c).store.accountMine(c.access?.device ?? "", String(id));
      return null;
    },
    "access.unlink": ({ id }, c) => {
      const g = gate(c), s = host.standing(c), a = g.accounts(s?.level === "owner").find((x) => x.id === String(id));
      if (!a || (s?.level !== "owner" && !(s?.person && samePerson(a.person, s.person)))) throw a ? new AccessRefusal(accessRefusal(s?.level ?? "viewer", "owner")) : new Error("That account isn't used here any more");
      // It would sign the person's own browsers out, for one that nobody has said is theirs (Q0117).
      const why = s?.level !== "owner" && c.access?.device ? g.store.mayNotEnd(c.access.device, a.id) : undefined;
      if (why) throw new AccessRefusal(why);
      g.store.unlinkAccount(a.id, c.access?.device);
      return null;
    },
    "access.signOut": ({ anyway }, c) => {
      const g = gate(c), device = c.access?.device;
      if (!device) throw new Error("This page is open at Qixi's own computer without signing in: there is nothing to sign out of");
      if (device.startsWith("app-")) throw new Error("This is Qixi's own window on its own computer: close Qixi instead");
      const first = beforeLeaving(g, device);
      if (first?.stuck) throw new AccessRefusal(first.text);
      if (first && anyway !== true) return { ask: `${first.text} Sign out anyway?` };
      // After the answer: ending the device closes this connection.
      setTimeout(() => {
        try {
          g.store.removeDevice(device, true);
        } catch (e) {
          console.error(`Qixi sign-in: couldn't sign a device out: ${(e as Error).message}`);
        }
      }, 50);
      return null;
    },
    "access.list": (_p, c) => {
      const g = gate(c), l = g.store.everybody(), on = host.connected(), accounts = g.accounts(true), asking = g.asking();
      return {
        people: l.people, invites: l.invites, devices: l.devices.map((d) => ({ ...d, connected: on.has(d.id), current: d.id === c.access?.device })),
        ...(accounts.length ? { accounts } : {}), ...(asking ? { asking } : {}), ...(g.store.several ? { bringing: g.store.bringing() } : {}),
        signIn: g.signIn, lan: g.addresses(), ...(!g.signIn && !g.lan ? { hint: NO_LAN } : {}),
      };
    },
    "access.invite": ({ person, level }, c) => {
      const g = gate(c);
      const i = g.store.invite({ person, level, by: c.actor.id });
      const path = `/sign-in#${i.code}`;
      return { id: i.id, person: i.person, level: i.level, expires: i.expires, path, urls: g.signInAddresses().map((a) => a + path) };
    },
    "access.cancelInvite": ({ id }, c) => {
      if (!gate(c).store.cancelInvite(String(id))) throw new Error("That link is used, ended or cancelled already");
      return null;
    },
    "access.removeDevice": ({ id }, c) => {
      const g = gate(c), self = c.access?.device === String(id), first = self ? beforeLeaving(g, String(id)) : undefined;
      if (first) throw new AccessRefusal(first.text);
      if (!g.store.removeDevice(String(id), self)) throw new Error("That device is signed out already");
      return null;
    },
    "access.setLevel": ({ person, level }, c) => {
      const g = gate(c);
      // Signed in themselves: the last owner can't lock everyone out by a slip.
      if (c.access?.device && level !== "owner" && samePerson(host.standing(c)?.person ?? "", String(person))) throw new Error("You can't take your own rights away: another server admin can");
      g.store.setLevel(String(person), level);
      return null;
    },
    "access.removePerson": ({ person }, c) => {
      const g = gate(c);
      if (samePerson(host.standing(c)?.person ?? c.actor.id, String(person))) throw new Error("You can't remove yourself: another server admin can");
      if (!g.store.removePerson(String(person))) throw new Error(`Nobody called ${person} is here`);
      return null;
    },
    "access.signOutPerson": ({ person }, c) => {
      const g = gate(c);
      if (samePerson(host.standing(c)?.person ?? c.actor.id, String(person))) throw new Error("You can't sign yourself out everywhere here: another server admin can, or the server's terminal (people sign-out)");
      if (!g.store.signOutPerson(String(person))) throw new Error(`Nobody called ${person} is here`);
      return null;
    },
    "access.asking": ({ on }, c) => {
      gate(c).store.setAsking(!!on);
      return null;
    },
    "access.bringing": ({ on }, c) => {
      gate(c).store.setBringing(!!on);
      return null;
    },
    "access.stopAnyone": (_p, c) => {
      gate(c).store.stopAnyone();
      return null;
    },
    "access.letIn": ({ id, person, level }, c) => gate(c).store.letIn({ id: String(id), person, level, by: c.actor.id }),
    "access.refuse": ({ id }, c) => {
      gate(c).store.refuseAsk(String(id), c.actor.id);
      return null;
    },
    "access.phone": (_p, c) => {
      const g = gate(c), at = g.signInAddresses()[0];
      if (!at) return { enabled: false, hint: g.lan ? "This computer has no address on a network now: connect it to the Wi-Fi, then type /phone again." : NO_LAN.replace("then make the link", "then type /phone again") };
      const i = g.store.invite({ person: c.actor.id, level: "owner", by: c.actor.id, phone: true, ...(c.access?.device ? { via: c.access.device } : {}) });
      const url = `${at}/sign-in#${i.code}`;
      return { enabled: true, url, qrSvg: qrSvg(url, 5), ...(g.server ? {} : { fingerprint: g.lan!.fingerprint }), expires: i.expires };
    },
  };
}
