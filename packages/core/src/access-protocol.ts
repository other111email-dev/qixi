/**
 * Who may connect (Qixi Q0058): the session's methods for people, one-time invite links and signed-in devices.
 * Additive in zhinu/v5. People only (an agent never lets anyone in), and the owner only, except `access.me` and
 * `access.signOut`.
 */

/** Owner: everything. Editor: edits designs and runs simulations. Viewer: looks only. */
export type AccessLevel = "owner" | "editor" | "viewer";

export interface AccessPerson {
  name: string;
  level: AccessLevel;
  /** On a server with several knowledge bases: not in the shared one, only in others (Q0117). `level` says nothing then. */
  guest?: true;
}

export interface AccessInvite {
  id: string;
  person: string;
  by: string;
  at: string;
  expires: string;
}

export interface AccessDevice {
  id: string;
  person: string;
  /** "Firefox on Android". */
  label: string;
  at: string;
  expires: string;
  lastSeen: string;
  /** A program of theirs with a key, not a browser (Q0081). */
  program?: boolean;
  /** Nobody used it for so long that it signs nobody in (Q0290). Its entry stays until it ends or is signed out. */
  idle?: true;
}

/** One of a person's own browsers, for them. */
export type OwnDevice = Pick<AccessDevice, "id" | "label" | "at" | "lastSeen" | "idle"> & { current?: true; /** It has a page open now. */ connected?: true; /** Accounts that were linked there while it is new: they stay when it is signed out, and Qixi asks whether they are theirs (Q0290). */ added?: SignInService[] };

/** Services whose accounts people can sign in with, where the owner set one up (Q0106). */
export const SIGN_IN_SERVICES = ["google", "github"] as const;
export type SignInService = (typeof SIGN_IN_SERVICES)[number];
export const SERVICE_NAME: Record<SignInService, string> = { google: "Google", github: "GitHub" };

/** An account at such a service that a person here signs in with. `name`: its address or handle, only to read. */
export interface AccessAccount {
  id: string;
  person: string;
  service: SignInService;
  name?: string;
  at: string;
  /** Added in a browser while that was new (Q0290): its person hasn't said yet that it is theirs. */
  unsure?: true;
}

/** An account at such a service that asks to join (Q0110). It reaches nothing here until an owner says yes. */
export interface AccessAsk {
  id: string;
  service: SignInService;
  /** Its address or handle, only to read: anybody can choose any handle. */
  name: string;
  at: string;
  /** Without an answer the request ends by itself. */
  expires: string;
  /** A name to give them here; "" when the owner has to think of one. */
  suggest: string;
  /** Somebody here whose name this could be taken for. */
  like?: string;
  /** Whom this account signed in here before, until it was ended or they were removed. */
  was?: { person: string; at: string; /** It was known to be their own, and they are here still. */ own?: true };
}

/** Whoever has an account comes in without a yes (Q0110, point 11): turned on in the server's terminal only, for a throwaway server. */
export interface AccessAnyone {
  level: Exclude<AccessLevel, "owner">;
  /** So many came in, of so many who may. */
  came: number;
  most: number;
  until: string;
}

/**
 * How this connection is known. `open`: from this computer with sign-in off (the default in a source checkout). `key`:
 * a program of a person's own (their Claude Code) with a key they made for it.
 */
export interface AccessMe {
  person: string;
  /** Theirs for good, where they are on the list: what a browser keeps for them goes by it, since a name can be given to somebody else. */
  id?: string;
  level: AccessLevel;
  via: "open" | "device" | "program" | "key";
  /** Sign-in is on for every connection, this computer's too. */
  signIn: boolean;
  device?: string;
  /** They own this knowledge base, on a server with several (Q0140): more than an editor may do inside it. */
  keeps?: true;
  /** This server shows no rules and no privacy page yet (QIXI_RULES, Q0420): no link leads there. */
  rulesLater?: true;
  /** This Qixi has backups an owner can see (Q0065). */
  backups?: boolean;
  /** The person's own browsers, with idle ones, the one that asks last seen now (`access.me`, not `hello`). None in one that is new: it isn't told of them there. */
  devices?: OwnDevice[];
  /** Where this server has their picture (`access.me`, not `hello`); none: a letter (Q0300). */
  picture?: string;
  /** The person's own accounts at Google or GitHub, and the services this Qixi offers (`access.me`, not `hello`). */
  accounts?: AccessAccount[];
  services?: SignInService[];
  /** For an owner: how many ask to join (Q0110); then the event `joinAsks` says it. None: left out. */
  asking?: number;
}

/** A link to give to a person: opened once, it signs that browser in. `urls` are complete addresses. */
export interface AccessLink {
  id: string;
  person: string;
  level: AccessLevel;
  expires: string;
  /** "/sign-in#<code>", for an address the page knows better than the server. */
  path: string;
  urls: string[];
}

export interface AccessList {
  people: AccessPerson[];
  invites: AccessInvite[];
  devices: (AccessDevice & { connected: boolean; current: boolean })[];
  /** What people sign in with besides links (Q0106); none: left out. */
  accounts?: AccessAccount[];
  /** Whether people who weren't invited may ask to join, and who waits (Q0110); left out where people can't sign in with an account. */
  asking?: { on: boolean; waiting: AccessAsk[]; anyone?: AccessAnyone };
  /** Whether people who aren't owners may bring somebody new to a knowledge base of theirs; only where there are several (Q0117). */
  bringing?: boolean;
  signIn: boolean;
  /** The addresses other devices open: a server's public one (Q0059), or those on the Wi-Fi (ZHINU_LAN=1); none: only this computer reaches Qixi. */
  lan: string[];
  /** Why a link would be no use now, if it would be. */
  hint?: string;
}

/** A phone of the caller's own (`/phone` in the chat). */
export type AccessPhone = { enabled: false; hint: string } | { enabled: true; url: string; qrSvg: string; fingerprint?: string; expires: string };

export interface AccessMethods {
  "access.me": { params: Record<string, never>; result: AccessMe };
  /** Sign this device out: its cookie ends and its connections close. Accounts stay linked. */
  "access.signOut": { params: Record<string, never>; result: null };
  "access.list": { params: Record<string, never>; result: AccessList };
  "access.invite": { params: { person: string; level: AccessLevel }; result: AccessLink };
  "access.cancelInvite": { params: { id: string }; result: null };
  "access.removeDevice": { params: { id: string }; result: null };
  /** Sign another browser of one's own out (Q0290). */
  "access.signOutOwn": { params: { id: string }; result: null };
  /** An `unsure` account is one's own. */
  "access.accountMine": { params: { id: string }; result: null };
  /** End signing in with an account: a person their own, an owner anybody's. The browsers it signed in are signed out, but for the one that asks. */
  "access.unlink": { params: { id: string }; result: null };
  "access.setLevel": { params: { person: string; level: AccessLevel }; result: null };
  /** Sign somebody out everywhere: their browsers, programs, unused links and accounts at Google or GitHub end. They stay on the list. */
  "access.signOutPerson": { params: { person: string }; result: null };
  /** Take somebody off the list: their devices and links end, and what the owner opened to them (a server AI, limits) goes. Their designs and chats stay. */
  "access.removePerson": { params: { person: string }; result: null };
  /** Let people who weren't invited ask to join (Q0110), or not: then the requests that wait end. */
  "access.asking": { params: { on: boolean }; result: null };
  /** Let people bring somebody new to knowledge bases of their own (Q0117), or only owners. Who is here stays. */
  "access.bringing": { params: { on: boolean }; result: null };
  /** Nobody comes in without a yes any more. Turning that on is for the server's terminal. */
  "access.stopAnyone": { params: Record<string, never>; result: null };
  /** Yes to a request: somebody new, under a name that nobody here has, whom that account signs in. */
  "access.letIn": { params: { id: string; person: string; level: Exclude<AccessLevel, "owner"> }; result: AccessPerson };
  /** A request from an account that was the caller's own until it ended: linked to them again. */
  "access.linkAsked": { params: { id: string }; result: null };
  /** No to a request: that account can't ask again. */
  "access.refuse": { params: { id: string }; result: null };
  "access.phone": { params: Record<string, never>; result: AccessPhone };
}

const RANK: Record<AccessLevel, number> = { viewer: 0, editor: 1, owner: 2 };

/** A picture's address, if it is one of this Qixi's own: no page of ours asks another site for one (Q0291). */
export const sameSitePicture = (at: string | undefined): string | undefined => (at && /^\/(?![/\\])/.test(at) ? at : undefined);

/** Whether `level` includes what `needed` may do. */
export function accessAllows(level: AccessLevel, needed: AccessLevel): boolean {
  return RANK[level] >= RANK[needed];
}

/** Refused by design: this person may not do it. An answer says so (`refused`), so that "Report a problem" doesn't take it for a fault. */
export class AccessRefusal extends Error {}

/** The levels as people read them. */
export const PERMISSION: Record<AccessLevel, string> = { owner: "Server admin", editor: "Editor", viewer: "Viewer" };
/** The refusal, in words for the person. `kb`: on a server with several knowledge bases (Q0140), whether whoever owns this one may do it. */
export function accessRefusal(level: AccessLevel, needed: AccessLevel, kb?: "its owner does" | "they own it"): string {
  if (needed === "owner" && kb) return kb === "they own it" ? "Only the server admin can do that: it reaches the server, not only this knowledge base, which you own." : "Only an owner of this knowledge base can do that.";
  const may = level === "viewer" ? "look, not change anything" : "edit designs and run simulations";
  return needed === "owner"
    ? `Only the server admin can do that. You have the permission ${PERMISSION[level]}: you can ${may}.`
    : `You have the permission Viewer: you can ${may}. Ask the server admin if you need to.`;
}
