/**
 * The knowledge bases a person is in, on a server with several (Qixi Q0117): what a page asks the server's front process,
 * at `/api/kbs`, outside any knowledge base. Elsewhere there is one, and nothing asks. GET answers `KbsMine`; POST takes a `KbsAsk`
 * and answers `KbsMine` with what was made. People only: a program's key doesn't reach it.
 */
import type { AccessLevel, SignInService } from "./access-protocol.ts";

export interface KbMine {
  id: string;
  name: string;
  /** The server's first one; the person's private one; one that people made together. */
  kind: "shared" | "own" | "together";
  level: AccessLevel;
  /** They may invite to it, rename it and delete it. */
  keeps: boolean;
  /** How many are in it, the person too. */
  count: number;
  /** Of one made together: the others' names, and who keeps it, when that is somebody else. */
  others?: string[];
  keeper?: string;
  /** The server admin paused it (Q0141): everybody in it looks, nobody changes anything. */
  paused?: true;
  /** How many may change it, the person too when they do. */
  editors: number;
  /** The shared one, when everybody on the server may look at it (Q0142). */
  everybody?: true;
  /** The shared one, for somebody who isn't in it: everybody on the server may look (Q0142). */
  looks?: true;
  /** They only look, and may copy a project out of it all the same. Whoever edits may always. */
  copies?: true;
}
export interface KbsMine {
  person: string;
  kbs: KbMine[];
  /** Deleted ones the person kept: still on the server, and can be brought back. */
  deleted: { id: string; name: string; at: string }[];
  /** Other browsers signed in as the person that they haven't said are theirs, older ones too. None: left out. */
  newDevices?: { id: string; label: string; at: string; /** It could say whose this browser is. */ may?: true; /** Nobody used it for long, so it signs nobody in now (Q0290). */ idle?: true;
    /** It came by the person's own account at this service: they are told, not asked. */ by?: SignInService;
    /** What saying that it isn't theirs ends too. */ ends?: { /** What it names, for `sure`. */ key: string; links: number; accounts: { service: SignInService; name?: string }[]; browsers: string[]; programs: number } }[];
  /** This browser is new itself: it can't answer about those until an earlier one said yes to it. */
  newHere?: true;
  /** With `newHere`: signing in here with the person's account at one of these shows that it is them (Q0290). */
  provenAt?: SignInService[];
}
export interface KbPerson {
  name: string;
  level: AccessLevel;
  keeps: boolean;
  you?: true;
  /** Invited, and hasn't signed in yet; `mine`: by the person who asks, who may make another link. */
  waits?: { mine: boolean };
}
export type KbPeople = {
  people: KbPerson[];
  /** Whom the person knows from another knowledge base, so they need no link. */
  known: string[];
};
export type KbsAsk =
  | { do: "own" }
  /**
   * About one of `newDevices`: it is theirs (`out`: and signed out all the same), or it isn't and is signed out, with its `ends`. `sure`: the
   * `key` of those that the page said first; when more would end, nothing is done.
   */
  | { do: "device"; id: string; mine: boolean; out?: true; sure?: string }
  | { do: "make"; name: string }
  | { do: "people"; id: string }
  /** Somebody known comes in at once; for a new name there is a link. */
  | { do: "invite"; id: string; person: string; level: "editor" | "viewer" }
  /** Another link for somebody the person invited who hasn't come. */
  | { do: "link"; id: string; person: string }
  | { do: "set"; id: string; person: string; level: "editor" | "viewer"; keeps: boolean }
  | { do: "takeOut"; id: string; person: string }
  | { do: "leave"; id: string }
  | { do: "rename"; id: string; name: string }
  | { do: "delete"; id: string }
  | { do: "bringBack"; id: string }
  /**
   * A project to another one the person is in (Q0118): `move` also takes it out of `id`, for who keeps that. `sure`: they
   * were told what stays behind and points at it.
   */
  | { do: "carry"; id: string; project: string; to: string; move: boolean; sure?: boolean }
  /** The server admin's three (Q0141 to Q0143): the list; stopping one or letting it go on; the settings, those that are given. */
  | { do: "server" }
  | { do: "pause"; id: string; on: boolean }
  | { do: "settings"; everybodyLooks?: boolean; mostInOne?: number; mostThrough?: number };
/** One knowledge base as the server admin sees it. Never what is in it, nor who else is in it. */
export interface KbOnServer {
  id: string;
  /** None for a private one: only that somebody has one. */
  name?: string;
  kind: KbMine["kind"];
  /** Who owns it; nobody, when they were removed from the server. */
  owners: string[];
  /** On the disk, with its settings, trash and chats. */
  bytes?: number;
  /** The day it was last open. */
  used?: string;
  /** Since when. */
  paused?: string;
}
export interface KbsServer {
  kbs: KbOnServer[];
  everybodyLooks: boolean;
  mostInOne: number;
  /** How many may come to the server through one person who isn't an admin; absent: this Qixi can't set it. */
  mostThrough?: number;
}
/** What POST answers. `link`: shown once. `stays`: nothing was done yet: what would stay and point at a project that moves. */
export type KbsAnswer = KbsMine & { made?: string; link?: { person: string; url: string; expires: string }; people?: KbPeople; carried?: KbCarried; stays?: string[]; server?: KbsServer };
/** `gone`: it isn't in the first one any more. `notes`: what to know about it. */
export interface KbCarried {
  id: string;
  name: string;
  title: string;
  folder: string;
  gone: boolean;
  notes: string[];
}
export type KbsError = { error: string };
