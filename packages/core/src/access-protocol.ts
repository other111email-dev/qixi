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
}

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
}

/**
 * How this connection is known. `open`: from this computer with sign-in off (the default in a source checkout). `key`:
 * a program of a person's own (their Claude Code) with a key they made for it.
 */
export interface AccessMe {
  person: string;
  level: AccessLevel;
  via: "open" | "device" | "program" | "key";
  /** Sign-in is on for every connection, this computer's too. */
  signIn: boolean;
  device?: string;
  /** This Qixi has backups an owner can see (Q0065). */
  backups?: boolean;
  /** The person's own accounts at Google or GitHub, and the services this Qixi offers (`access.me`, not `hello`). */
  accounts?: AccessAccount[];
  services?: SignInService[];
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
  /** Sign this device out: its cookie ends and its connections close. */
  "access.signOut": { params: Record<string, never>; result: null };
  "access.list": { params: Record<string, never>; result: AccessList };
  "access.invite": { params: { person: string; level: AccessLevel }; result: AccessLink };
  "access.cancelInvite": { params: { id: string }; result: null };
  "access.removeDevice": { params: { id: string }; result: null };
  /** End signing in with an account: a person their own, an owner anybody's. The browsers it signed in are signed out, but for the one that asks. */
  "access.unlink": { params: { id: string }; result: null };
  "access.setLevel": { params: { person: string; level: AccessLevel }; result: null };
  /** Sign somebody out everywhere: their browsers, programs, unused links and accounts at Google or GitHub end. They stay on the list. */
  "access.signOutPerson": { params: { person: string }; result: null };
  /** Take somebody off the list: their devices and links end, and what the owner opened to them (a server AI, limits) goes. Their designs and chats stay. */
  "access.removePerson": { params: { person: string }; result: null };
  "access.phone": { params: Record<string, never>; result: AccessPhone };
}

const RANK: Record<AccessLevel, number> = { viewer: 0, editor: 1, owner: 2 };

/** Whether `level` includes what `needed` may do. */
export function accessAllows(level: AccessLevel, needed: AccessLevel): boolean {
  return RANK[level] >= RANK[needed];
}

/** Refused by design: this person may not do it. An answer says so (`refused`), so that "Report a problem" doesn't take it for a fault. */
export class AccessRefusal extends Error {}

/** The levels as people read them. */
export const PERMISSION: Record<AccessLevel, string> = { owner: "Owner", editor: "Edit", viewer: "View" };
/** The refusal, in words for the person. */
export function accessRefusal(level: AccessLevel, needed: AccessLevel): string {
  const may = level === "viewer" ? "look, not change anything" : "edit designs and run simulations";
  return needed === "owner"
    ? `Only the owner of this Qixi can do that. You have the permission ${PERMISSION[level]}: you can ${may}.`
    : `You have the permission View: you can ${may}. Ask the owner of this Qixi if you need to.`;
}
