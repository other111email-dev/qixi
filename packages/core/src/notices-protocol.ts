/**
 * Notifications (Q0260): what a page and Qixi's server say about them, at one address of the whole server. The app's own
 * request (`GET /api/notices?after=…`) is in the record.
 */
export const NOTICES_PATH = "/api/notices";

/** An answer is finished; an AI asks something; somebody calls with @ in a room. */
export const NOTICE_KINDS = ["answer", "asks", "called"] as const;
export type NoticeKind = (typeof NOTICE_KINDS)[number];

/** Of this browser, or of the app it runs in. */
export interface NoticesMine {
  /** The server's public key, for the browser's subscription. */
  key: string;
  /** undefined: off here. `shown`: false when Android doesn't let the app show them (known once the app has asked). */
  here?: { way: "web" | "app"; kinds: NoticeKind[]; names: boolean; shown?: boolean };
  /** On for this person in some browser or app: only then a page says that it is being looked at. */
  anywhere: boolean;
}
export type NoticesAsk =
  | { do: "on"; way: "web"; to: { endpoint: string; p256dh: string; auth: string } }
  | { do: "on"; way: "app" }
  /** The browser has another subscription now. Nothing where it is off. */
  | { do: "moved"; to: { endpoint: string; p256dh: string; auth: string } }
  | { do: "set"; kinds?: NoticeKind[]; names?: boolean }
  | { do: "try" }
  | { do: "off" }
  /** The page is in sight (or not any more), in this knowledge base. */
  | { do: "looking"; kb?: string; on: boolean };

/** What the app's `GET` answers. */
export interface NoticesNews {
  on: boolean;
  /** An answer is being made for this person. */
  running: boolean;
  next: number;
  notices: { id: number; kind: NoticeKind; title: string; body: string; open: string }[];
}
/** A page says so again after this long; the server forgets it a little later. Chosen: a notice may be missing for a minute after a browser crashed. */
export const LOOKING_S = 45;

/** The Android app from this number on takes shared files and shows notifications (the contract in Q0260); the address asks it to begin. */
export const APP_NOTICES = "app.qixi.mobile://notices";
export const APP_NOTICES_FROM = "\\bQixiApp/([3-9]|\\d\\d)";
